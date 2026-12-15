/**
 * The MCP-App widgets (the embedded modelers): the static half of a registry
 * row, ONE list for every designIQ MCP server that serves them. A row says
 * which notation has a widget, the apps/web/dist file its single-file bundle
 * is built to, the ui:// name stem, the open_* tool and its display title.
 * The per-server half (a tool's description and input shape, how a call
 * resolves, links and summarises, reading and serving the HTML) stays with
 * each server; the Live Host's lives in apps/live-host/src/http/mcp.ts.
 *
 * Pure data and browser-safe: it imports the notation registry's index and the
 * tool-name derivation, nothing else (CI-enforced: pnpm arch, rules
 * mcp-kit-index-stays-browser-safe and mcp-kit-widgets-read-the-registry-only).
 */
import { mcpAppToolName } from "@designiq/contracts/mcp-app";
import { byExtension, byId } from "@designiq/notations";

export interface McpAppWidget {
  /** registry notation id — the generated rows resolve `id` WITH it
   *  (findModelPath is bpmn-first without it) */
  readonly notation: string;
  /** the widget upgrades to live co-editing (mint_ws_ticket is registered for
   *  the served widgets that do; the DMN widget deliberately never mints) */
  readonly live: boolean;
  /** apps/web/dist/<file> — apps/web/package.json's build chain emits it */
  readonly file: string;
  /** `ui://designiq/<name>-<hash8>.html` (the tests pin the prefix) */
  readonly name: string;
  /** mcpAppToolName for every row (@designiq/contracts/mcp-app: open_modeler /
   *  open_decision_modeler are wire-pinned there, the SPA's assist prompt
   *  derives the same name) */
  readonly tool: string;
  /** the display title hosts show instead of the tool name — the pinned twins
   *  spell their notation, the generated rows derive it from the label */
  readonly title: string;
}

const BPMN_WIDGET: McpAppWidget = {
  notation: "bpmn",
  live: true,
  file: "mcp-app.html",
  name: "modeler",
  tool: mcpAppToolName("bpmn"),
  title: "Open BPMN modeler",
};
const DMN_WIDGET: McpAppWidget = {
  notation: "dmn",
  live: false,
  file: "mcp-app-dmn.html",
  name: "decision-modeler",
  tool: mcpAppToolName("dmn"),
  title: "Open DMN modeler",
};
/** the notations whose widget is a Miragon renderer on the widget core
 *  (apps/web/src/mcp-app/miragon-main.ts). Adding one = this id + its renderer
 *  spec in apps/web/src/notations/miragon (the build derives the bundle).
 *  The board is deliberately absent: it holds a live session per model it
 *  shows, and a widget's ws ticket (mint_ws_ticket) admits one room. */
export const MIRAGON_WIDGET_NOTATIONS = [
  "wardley",
  "team-topology",
  "event-storming",
  "context-map",
  "value-chain",
] as const;
/** a core-based widget: everything derives from the descriptor */
const generatedWidget = (id: string): McpAppWidget => {
  const n = byId(id);
  // a typo here must fail the boot, not surface as a phantom tool at call time
  if (!n) throw new Error(`widget registry: unknown notation '${id}'`);
  return {
    notation: n.id,
    live: true,
    file: `mcp-app-${n.id}.html`,
    name: `${n.id}-modeler`,
    tool: mcpAppToolName(n.id),
    title: `Open ${n.label} modeler`,
  };
};
/** every widget, in registration order — the order is behaviour: tools/list
 *  and the instruction sentence follow it, and the Live Host binds
 *  mint_ws_ticket to the FIRST served live widget */
export const MCP_APP_WIDGETS: readonly McpAppWidget[] = [
  BPMN_WIDGET,
  DMN_WIDGET,
  ...MIRAGON_WIDGET_NOTATIONS.map(generatedWidget),
];
/** the dist files the widgets live in — the servers' test stubs and the web
 *  build's own check derive from this list */
export const WIDGET_FILES: readonly string[] = MCP_APP_WIDGETS.map((w) => w.file);
/** the notations a designIQ modeler opens, in MCP_APP_WIDGETS order (what New… offers, the only notations a
 *  modeler's own calls and records name) */
export const MODELER_NOTATIONS: readonly string[] = MCP_APP_WIDGETS.map((w) => w.notation);
/** the modeler notation of a model path (its extension's, longest suffix wins), undefined when no designIQ
 *  modeler opens it (Markdown, a board, any other file, no path) */
export function modelerNotationOf(path: string | undefined): string | undefined {
  if (path === undefined) return undefined;
  const id = byExtension(path)?.id;
  return id !== undefined && MODELER_NOTATIONS.includes(id) ? id : undefined;
}
/** designIQ local's one widget: every engine of MCP_APP_WIDGETS in one file. Never in WIDGET_FILES: the Live
 *  Host serves those seven and counts its tools by them. `budget` is the byte size the served file stays below
 *  (designIQ local's .mcpb build refuses one at or above it) */
export const LOCAL_WIDGET = { file: "mcp-app-local.html", name: "modeler", budget: 4_000_000 } as const;
