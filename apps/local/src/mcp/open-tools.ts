/**
 * The open_* tools, one per MCP-App widget (MCP_APP_WIDGETS, named by mcpAppToolName
 * so the widget bundles run unchanged; docs/local-designiq-design.md#open-hint).
 *
 * Input {path, root?}. The model gets one header line and a hint, never the file's
 * text: "Opened <path> (<notation>, N lines)." and then, worded per kind, per the
 * client's declared io.modelcontextprotocol/ui capability and per the connection the
 * client's name stands for, whether a modeler can show. Cowork and bridged routes
 * declare the capability without rendering, so the mcpb hint stays conditional; Claude
 * Desktop's unified Chat and Cowork connect as local-agent-mode-*, which never reads a
 * ui:// resource (claude-ai-mcp#1133), and its classic chat as claude-ai, where a new
 * chat may mount the widget only with the next message (claude-code#108122). Both are
 * inferred from reports, not verified. The widget learns the folder's root id from its
 * first read (ContentWire.repo); the result's _meta["designiq/repo"] carries it too, as
 * a bonus for hosts that pass result _meta on.
 *
 * Registration never depends on the declared capability. In the mcpb kind an open_*
 * tool with a served widget names its `ui://` resource; in the plugin kind (no
 * resources, no app-only tools) and for a widget whose file is missing it is a plain
 * tool, so no host tries to mount a modeler that cannot load.
 */
import { MCP_APP_WIDGETS, type McpAppWidget } from "@designiq/mcp-kit/widgets";
import { byExtension, byId } from "@designiq/notations";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { withArticle } from "../domain/article.ts";
import type { Kind } from "../domain/folder.ts";
import { Refusal } from "../domain/refusal.ts";
import type { ToolContext } from "./context.ts";
import { guarded } from "./errors.ts";
import { rootArg } from "./folder-tools.ts";
import { folderFacts, folderLine, inFolder, outsideNote, pathArg } from "./model-tools.ts";
import { modelResult, type ToolResult } from "./results.ts";
import type { ServedWidget } from "./widgets.ts";

/** whether and where a modeler can show, as the hint words it */
export type ModelerState = "may-show" | "may-not-show" | "not-on-this-connection" | "no-widget" | "plugin";

/**
 * The connection a client's name (clientInfo.name) stands for, as far as the hint
 * words it: Claude Desktop's unified Chat and Cowork (local-agent-mode-*), which never
 * render a local server's modeler, its classic chat (claude-ai), or another client.
 */
export type Connection = "local-agent-mode" | "claude-ai" | "other";

export function connectionOf(clientName: string | undefined): Connection {
  if (clientName?.startsWith("local-agent-mode-")) return "local-agent-mode";
  if (clientName === "claude-ai") return "claude-ai";
  return "other";
}

export function modelerState(kind: Kind, served: boolean, declared: boolean, connection: Connection): ModelerState {
  if (kind === "plugin") return "plugin";
  if (!served) return "no-widget";
  if (connection === "local-agent-mode") return "not-on-this-connection";
  return declared ? "may-show" : "may-not-show";
}

/** the hint adds that a new chat may show the modeler only after the user's next message */
export const mayShowAfterNextMessage = (state: ModelerState, connection: Connection): boolean =>
  state === "may-show" && connection === "claude-ai";

/** the model-visible answer of an open_* tool */
export function openHint(
  state: ModelerState,
  path: string,
  label: string,
  lines: number,
  client: { name: string | undefined; connection: Connection } = { name: undefined, connection: "other" },
): string {
  const opened = `Opened ${path} (${label}, ${lines} ${lines === 1 ? "line" : "lines"}).`;
  switch (state) {
    case "may-show":
      return (
        `${opened} The modeler shows beside the chat if this app renders MCP Apps. ` +
        (mayShowAfterNextMessage(state, client.connection)
          ? "In a new chat it may show only after the user's next message. "
          : "") +
        "If the user sees no modeler, say so; never read or print the file yourself."
      );
    case "not-on-this-connection":
      return (
        `${opened} The modeler does not show over this connection (${client.name ?? "local-agent-mode"}): Claude ` +
        "Desktop's unified Chat and Cowork do not render designIQ's modelers. Tell the user so and suggest the Code " +
        "tab or an incognito chat, where it shows; never read or print the file yourself."
      );
    case "may-not-show":
      return (
        `${opened} This client did not declare MCP Apps support (io.modelcontextprotocol/ui), so the modeler may ` +
        "not show. If the user sees no modeler, say so; never read or print the file yourself."
      );
    case "no-widget":
      return (
        `${opened} No modeler can show: this designIQ server was started without the ${label} modeler's widget ` +
        "file. Tell the user; never read or print the file yourself."
      );
    case "plugin":
      return (
        `${opened} No modeler shows here: this designIQ server runs as a Claude Code plugin, which shows no ` +
        "MCP App. Do not read or print the file yourself; tell the user to open the model in Claude Desktop with " +
        "the designIQ local desktop extension."
      );
  }
}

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

export function registerOpenTools(server: McpServer, tc: ToolContext, served: readonly ServedWidget[]): void {
  const { deps } = tc;
  for (const widget of MCP_APP_WIDGETS) {
    const n = byId(widget.notation);
    const label = n?.label ?? widget.notation;
    const servedWidget = served.find((s) => s.widget.tool === widget.tool);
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
        const lines = lineCount((await inFolder(at, () => at.ctx.store.read(at.ctx.repo, path))).content);
        const declared = tc.uiDeclared();
        const client = tc.server.server.getClientVersion()?.name;
        const connection = connectionOf(client);
        const state = modelerState(deps.kind, servedWidget !== undefined, declared, connection);
        const hint = openHint(state, path, label, lines, { name: client, connection });
        return modelResult(
          `${hint}${folderLine(at)}${outsideNote(at)}`,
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
          },
          { "designiq/repo": at.ctx.id },
        );
      },
      { debug: deps.debug },
    );
    if (servedWidget !== undefined) {
      registerAppTool(server, widget.tool, { ...config, _meta: { ui: { resourceUri: servedWidget.uri } } }, handler);
    } else {
      server.registerTool(widget.tool, config, handler);
    }
  }
}
