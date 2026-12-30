/**
 * The open_* tools, one per MCP-App widget (MCP_APP_WIDGETS, named by mcpAppToolName
 * so the widget bundles run unchanged; docs/local-designiq-design.md#open-hint).
 *
 * Input {path, root?}. A file above the size cap is refused (aboveCap of
 * application/models.ts): none of its modeler's saves could land. The model gets
 * one header line and a hint, never the file's
 * text: "Opened <path> (<notation>, N lines)." and then, worded per kind, per the
 * client's declared io.modelcontextprotocol/ui capability and per the connection the
 * client's name stands for, whether a modeler can show. Cowork and bridged routes
 * declare the capability without rendering, so the mcpb hint stays conditional. Claude
 * Desktop runs a tool over a connection named local-agent-mode-* in its unified Chat and
 * Cowork, and in a new chat too: there the modeler is reported to show from the user's
 * next message on, read over the claude-ai connection (claude-code#108122), and in some
 * cloud sessions not at all (claude-ai-mcp#1133), while a local Cowork session showed
 * it. The name does not tell these apart, so the hint never says that the modeler
 * cannot show; it tells Claude to ask for the next message first. All of it is inferred
 * from reports, not verified. The widget learns the folder's root id from its
 * first read (ContentWire.repo); the result's _meta["designiq/repo"] carries it too, as
 * a bonus for hosts that pass result _meta on.
 *
 * Where a modeler may show (may-show, may-not-show), the open names it: a new modeler id
 * (@designiq/contracts/modeler) on the text's last line, "Modeler id: <id>. <note>",
 * which Claude is expected to replay on a chat reload, and as
 * structuredContent.modelerId and _meta["designiq/modeler"]. The note tells Claude to
 * ask modeler_state (modeler-tools.ts) with that id which model the modeler shows before
 * it works on the one the user has open: the user may have opened another since. Its
 * record (ports/modelers.ts: the folder, the model, what the modeler shows) is written
 * before the answer, since the host mounts the modeler after it, maybe in its other
 * server process. No id when the record cannot be written, nor for a path a modeler does
 * not keep or a folder whose path holds a control character or a line separator. Such a
 * path or folder shows as a JSON string (oneLine of domain/modelers.ts), so no line of
 * the text starts inside it and no line is ever a Modeler line but the server's own. The
 * tools stay read-only: they write designIQ's own state, as every folder resolve does,
 * never a file of the user's.
 *
 * Registration never depends on the declared capability. In the mcpb kind with the
 * modeler widget served every open_* tool names its one `ui://` resource, which opens a
 * model of any of the seven notations; in the plugin kind (no resources, no app-only
 * tools) and when the widget's file is missing it is a plain tool, so no host tries to
 * mount a modeler that cannot load.
 */
import { keepablePath, MODELER_META, modelerLine, OPEN_RESULT_REPO_META } from "@designiq/contracts/modeler";
import { MCP_APP_WIDGETS, type McpAppWidget } from "@designiq/mcp-kit/widgets";
import { byExtension, byId } from "@designiq/notations";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { readNamed } from "../application/agent-presence.ts";
import { aboveCap } from "../application/models.ts";
import { withArticle } from "../domain/article.ts";
import type { Kind } from "../domain/folder.ts";
import { keepableRoot, oneLine } from "../domain/modelers.ts";
import { SERVER_TITLE } from "../domain/names.ts";
import { Refusal } from "../domain/refusal.ts";
import type { ToolContext } from "./context.ts";
import { guarded } from "./errors.ts";
import { rootArg } from "./folder-tools.ts";
import { folderFacts, folderLine, inFolder, outsideNote, pathArg } from "./model-tools.ts";
import { modelResult, type ToolResult } from "./results.ts";
import type { ServedWidget } from "./widgets.ts";

/** whether and where a modeler can show, as the hint words it */
export type ModelerState = "may-show" | "may-not-show" | "no-widget" | "plugin";

/**
 * The connection a client's name (clientInfo.name) stands for, as far as the hint
 * words it: the one Claude Desktop runs a tool over in its unified Chat, in Cowork and
 * in a new chat (local-agent-mode-*), the classic chat's own (claude-ai), or another
 * client. No name says that a modeler cannot show.
 */
export type Connection = "local-agent-mode" | "claude-ai" | "other";

export function connectionOf(clientName: string | undefined): Connection {
  if (clientName?.startsWith("local-agent-mode-")) return "local-agent-mode";
  if (clientName === "claude-ai") return "claude-ai";
  return "other";
}

export function modelerState(kind: Kind, served: boolean, declared: boolean): ModelerState {
  if (kind === "plugin") return "plugin";
  if (!served) return "no-widget";
  return declared ? "may-show" : "may-not-show";
}

/**
 * the hint adds that a new chat may show the modeler only after the user's next message,
 * and that Claude asks for one before it gives up (claude-code#108122)
 */
export const mayShowAfterNextMessage = (state: ModelerState, connection: Connection): boolean =>
  state === "may-show" && connection === "local-agent-mode";

/** the model-visible answer of an open_* tool */
export function openHint(
  state: ModelerState,
  path: string,
  label: string,
  lines: number,
  client: { name: string | undefined; connection: Connection } = { name: undefined, connection: "other" },
): string {
  const opened = `Opened ${oneLine(path)} (${label}, ${lines} ${lines === 1 ? "line" : "lines"}).`;
  switch (state) {
    case "may-show":
      return mayShowAfterNextMessage(state, client.connection)
        ? `${opened} The modeler shows beside the chat if this app renders MCP Apps. Over this connection ` +
            `(${client.name ?? "local-agent-mode"}), reports say Claude Desktop shows it in a new chat only after ` +
            "the user's next message, and in some unified Chat or Cowork sessions not at all. If the user sees no " +
            "modeler, ask them to send any message and call this tool again then; if it still does not show, say " +
            "so and suggest the Code tab or an incognito chat; never read or print the file yourself."
        : `${opened} The modeler shows beside the chat if this app renders MCP Apps. ` +
            "If the user sees no modeler, say so; never read or print the file yourself.";
    case "may-not-show":
      return (
        `${opened} This client did not declare MCP Apps support (io.modelcontextprotocol/ui), so the modeler may ` +
        "not show. If the user sees no modeler, say so; never read or print the file yourself."
      );
    case "no-widget":
      return (
        `${opened} No modeler can show: this designIQ server was started without its modeler widget file. ` +
        "Tell the user; never read or print the file yourself."
      );
    case "plugin":
      return (
        `${opened} No modeler shows here: this designIQ server runs as a Claude Code plugin, which shows no ` +
        "MCP App. Do not read or print the file yourself; tell the user to open the model in Claude Desktop with " +
        `the ${SERVER_TITLE} desktop extension.`
      );
  }
}

/** what the open result's Modeler line tells Claude: the model it shows may change, and modeler_state says which */
export const MODELER_NOTE =
  "The user can open other models in this modeler, so before you work on the model they have open, call " +
  "modeler_state with this id.";

/** lines of a text the way an editor counts them */
export function lineCount(text: string): number {
  if (text === "") return 0;
  return text.split(/\r\n|\r|\n/).length - (/(\r\n|\r|\n)$/.test(text) ? 1 : 0);
}

/** an open_* tool's description: designIQ, the notation and "modeler", for hosts that defer tools behind a search */
export function openDescription(widget: McpAppWidget): string {
  const n = byId(widget.notation);
  const label = n?.label ?? widget.notation;
  const noun = n?.noun.singular ?? "model";
  const exts = n?.extensions.join("/") ?? "";
  return (
    `designIQ ${label} modeler: open ${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun} (${exts}) of the content ` +
    "repository in the interactive designIQ " +
    `${label} modeler beside the chat, where the user sees and edits it. The modeler loads and saves the file ` +
    "itself; you get one line (path, line count) and whether a modeler can show here, never the file's text."
  );
}

export function registerOpenTools(server: McpServer, tc: ToolContext, served: ServedWidget | undefined): void {
  const { deps } = tc;
  for (const widget of MCP_APP_WIDGETS) {
    const n = byId(widget.notation);
    const label = n?.label ?? widget.notation;
    const config = {
      title: widget.title,
      description: openDescription(widget),
      inputSchema: z.object({ path: pathArg, root: rootArg }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    };
    const handler = guarded<{ path: string; root?: string }>(
      widget.tool,
      deps.log,
      async ({ path, root }): Promise<ToolResult> => {
        const at = await tc.repoFor(widget.tool, { root });
        const notation = byExtension(path)?.id;
        if (notation !== widget.notation) {
          const other = MCP_APP_WIDGETS.find((w) => w.notation === notation);
          throw new Refusal(
            "open/wrong-notation",
            `Refused: ${path} is not ${withArticle(n?.noun.singular ?? widget.notation)} (${n?.extensions.join(" ") ?? ""}).` +
              (other ? ` Open it with ${other.tool}.` : notation !== undefined ? " Its notation has no modeler." : ""),
          );
        }
        // the text is read to count its lines and never leaves this function
        const stored = await inFolder(at, () => readNamed(at.ctx, path));
        // a file above the size cap: none of the modeler's saves could land
        const tooLarge = aboveCap(at.ctx, path, stored.content);
        if (tooLarge) throw tooLarge;
        const lines = lineCount(stored.content);
        const declared = tc.uiDeclared();
        const client = tc.server.server.getClientVersion()?.name;
        const connection = connectionOf(client);
        const state = modelerState(deps.kind, served !== undefined, declared);
        const hint = openHint(state, path, label, lines, { name: client, connection });
        // a modeler that may show is named, its record written before the answer; not for a path or a folder a
        // record does not keep (the text quotes those on one line, oneLine)
        const folder = at.ctx.repo.root;
        const modeler =
          (state === "may-show" || state === "may-not-show") && keepablePath(path) && keepableRoot(folder)
            ? deps.modelers?.mint({ root: folder, notation: widget.notation, path })
            : undefined;
        const line = modeler !== undefined ? modelerLine(modeler, MODELER_NOTE) : undefined;
        return modelResult(
          `${hint}${folderLine(at)}${outsideNote(at)}${line !== undefined ? `\n${line}` : ""}`,
          {
            path,
            notation: widget.notation,
            lines,
            ...folderFacts(at),
            repo: at.ctx.id,
            uiDeclared: declared,
            client: client ?? null,
            connection,
            modeler: state,
            mayShowAfterNextMessage: mayShowAfterNextMessage(state, connection),
            hint,
            ...(at.outsideRoots ? { outsideRoots: true } : {}),
            ...(modeler !== undefined ? { modelerId: modeler, modelerLine: line } : {}),
          },
          { [OPEN_RESULT_REPO_META]: at.ctx.id, ...(modeler !== undefined ? { [MODELER_META]: modeler } : {}) },
        );
      },
      { debug: deps.debug },
    );
    if (served !== undefined) {
      registerAppTool(server, widget.tool, { ...config, _meta: { ui: { resourceUri: served.uri } } }, handler);
    } else {
      server.registerTool(widget.tool, config, handler);
    }
  }
}
