/**
 * designIQ local's MCP server (ADR 0010): the tools, the widget resources and the
 * folder state of one process, on the dependencies src/server.ts builds.
 *
 * What is registered depends on the kind, never on the client's declared UI
 * capability (docs/local-designiq-design.md#registration-and-the-kind): both kinds
 * get the model-visible tools; only the mcpb kind gets the `ui://` widget resources
 * and the app-only tools, whose every call carries the widget key.
 *
 * One registration function per tool group, each in its own file beside this one,
 * on the same ToolContext, in the order tools/list shows them.
 */
import { editNotationsOf } from "@designiq/model-engines";
import { ENGINES } from "@designiq/model-engines/engines";
import { McpServer } from "@modelcontextprotocol/server";

import { FolderState, ROOTS_TIMEOUT_MS, type RootsAnswer } from "../domain/folder.ts";
import { registerAppOnlyTools } from "./app-tools.ts";
import { createToolContext, type ServerDeps, type ToolContext } from "./context.ts";
import { registerDecisionTools } from "./decision-tools.ts";
import { registerEditTools } from "./edit-tools.ts";
import { registerFolderTools } from "./folder-tools.ts";
import { registerImportTools } from "./import-tools.ts";
import { instructionsFor } from "./instructions.ts";
import { registerModelTools } from "./model-tools.ts";
import { registerOpenTools } from "./open-tools.ts";
import { registerOutlineTools } from "./outline-tools.ts";
import { registerWidgetResources, servedWidgets } from "./widgets.ts";

/** serverInfo.name: the server key both artifacts use (.mcp.json, the .mcpb manifest) */
export const SERVER_NAME = "designiq-local";
/** serverInfo.title: the one name the user sees, in both kinds, as the .mcpb manifest's display_name */
export const SERVER_TITLE = "designIQ local";

export interface LocalServer {
  readonly server: McpServer;
  readonly folders: FolderState;
  readonly tools: ToolContext;
}

export function createLocalServer(deps: ServerDeps): LocalServer {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      title: SERVER_TITLE,
      version: deps.version,
    },
    // the shipped registry's INSTRUCTIONS, unless a test hands in its own engines
    { instructions: instructionsFor(editNotationsOf(deps.engines.registry ?? ENGINES)) },
  );

  const timeout = deps.rootsTimeoutMs ?? ROOTS_TIMEOUT_MS;
  const roots = async (): Promise<RootsAnswer> => {
    const declared = server.server.getClientCapabilities()?.roots as { listChanged?: boolean } | undefined;
    if (declared === undefined) return { supported: false, listChanged: false, uris: [] };
    const answer = await server.server.listRoots(undefined, { timeout });
    return { supported: true, listChanged: declared.listChanged === true, uris: answer.roots.map((r) => r.uri) };
  };
  const folders = new FolderState({
    kind: deps.kind,
    env: deps.env,
    probe: deps.probe,
    roots,
    log: deps.log,
    rootsTimeoutMs: timeout,
    ...(deps.places ? { places: deps.places } : {}),
  });
  const tools = createToolContext(server, deps, folders);
  const served = deps.kind === "mcpb" && deps.widgets ? servedWidgets(deps.widgets, deps.log) : [];

  registerFolderTools(server, tools);
  registerModelTools(server, tools);
  registerImportTools(server, tools);
  registerOutlineTools(server, tools);
  registerEditTools(server, tools);
  registerDecisionTools(server, tools);
  registerOpenTools(server, tools, served);
  if (deps.kind === "mcpb" && deps.widgets) {
    registerWidgetResources(server, served);
    registerAppOnlyTools(server, tools, deps.widgets, served);
  }

  server.server.setNotificationHandler("notifications/roots/list_changed", async () => {
    try {
      await folders.rootsChanged();
    } catch (e) {
      deps.log(`roots change not applied: ${(e as { code?: unknown } | null)?.code ?? "error"}`);
    }
  });
  server.server.oninitialized = () => {
    const client = server.server.getClientVersion();
    deps.log(
      `client ${client ? `${client.name} ${client.version}` : "unknown"}, protocol ` +
        `${server.server.getNegotiatedProtocolVersion() ?? "unknown"}, MCP Apps ${tools.uiDeclared() ? "declared" : "not declared"}, ` +
        `roots ${server.server.getClientCapabilities()?.roots ? "offered" : "not offered"}`,
    );
  };

  return { server, folders, tools };
}
