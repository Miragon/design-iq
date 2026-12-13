/**
 * The MCP-App widget resource of the mcpb kind
 * (docs/local-designiq-design.md#widget-changes, #widget-key): one `ui://` resource,
 * the modeler widget apps/web builds for designIQ local (LOCAL_WIDGET, every modeler
 * in one page), its HTML with the boot payload {readonly: false, local: true,
 * widgetKey} put in place of the "__DESIGNIQ_BOOT__" marker, as the Live Host does
 * with its own boot (apps/live-host/src/http/mcp.ts), without a publicUrl, which
 * hides "Open in designIQ". Every open tool and every app-only tool names it. The
 * only resource this server has: no model files, no templates. The Live Host's
 * seven widget files (WIDGET_FILES) are never served here, even when they lie
 * beside it: each opens one notation, so a model of another one chosen in its
 * Open… would end on a refused read (path/wrong-notation).
 *
 * The hash in the URI folds in the served HTML, key included: hosts cache resources
 * by URI, so a new widget build or a rotated key must mint a new URI, or a cached
 * widget keeps booting with the old key. The hash of a 32-byte random key tells
 * nothing about it.
 *
 * The read content asks Claude to open the modeler in its side panel
 * (WIDGET_RESOURCE_UI), where Claude has one.
 */
import { createHash } from "node:crypto";

import type { WidgetBootWire } from "@designiq/contracts/live-host";
import { LOCAL_WIDGET, MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { byId } from "@designiq/notations";
import {
  type McpUiAppResourceConfig,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";

import type { WidgetDeps } from "./context.ts";

/** ext-apps 2.0.4's `_meta.ui` of a `ui://` resource (McpUiResourceMeta, which /server does not export) */
type McpUiResourceMeta = NonNullable<NonNullable<McpUiAppResourceConfig["_meta"]>["ui"]>;

/**
 * `_meta.ui` of every widget's read content. `preferredDisplayMode` is Claude's own
 * extension, in neither the MCP Apps spec nor ext-apps' types, so other hosts ignore
 * it: "fullscreen" asks Claude to move the view into its side panel once, without a
 * click, after the open call returned without an error (the view then reports the
 * display mode fullscreen). Claude reads it on the content of `resources/read`, not
 * on the listing (claude.com/docs/connectors/building/mcp-apps/display-modes, read
 * 2026-12-09). Where Claude has no side panel the view stays in the chat.
 */
interface WidgetResourceUi extends McpUiResourceMeta {
  readonly preferredDisplayMode: "fullscreen";
}

const WIDGET_RESOURCE_UI: WidgetResourceUi = { preferredDisplayMode: "fullscreen" };

/** the marker apps/web leaves in the widget's head, a quoted JS string */
export const BOOT_MARKER = '"__DESIGNIQ_BOOT__"';

export interface ServedWidget {
  readonly uri: string;
  /** the HTML as served, boot in place */
  readonly html: string;
}

/**
 * The boot as the JS string literal that replaces the marker: stringified twice
 * (the marker sits inside a quoted string), `<` escaped so no value can close the
 * inline script element.
 */
export function bootLiteral(key: string): string {
  const boot = { readonly: false, local: true, widgetKey: key } satisfies WidgetBootWire;
  return JSON.stringify(JSON.stringify(boot)).replaceAll("<", "\\u003C");
}

/**
 * The widget this process serves: LOCAL_WIDGET's file when it was found and carries the
 * marker. One at or above its budget is served all the same and logged: the build guard
 * (scripts/build-mcpb.ts) refuses such a bundle, so here it is a hand-built folder.
 */
export function servedWidget(widgets: WidgetDeps, log: (line: string) => void): ServedWidget | undefined {
  const raw = widgets.html.get(LOCAL_WIDGET.file);
  if (raw === undefined) return undefined;
  if (!raw.includes(BOOT_MARKER)) {
    log(`${LOCAL_WIDGET.file} has no boot marker, so no modeler could reach this server; not served`);
    return undefined;
  }
  // a replacer FUNCTION: a replacement string would expand `$` patterns
  const html = raw.replace(BOOT_MARKER, () => bootLiteral(widgets.key));
  const bytes = Buffer.byteLength(html);
  if (bytes >= LOCAL_WIDGET.budget) {
    log(
      `modeler widget: ${LOCAL_WIDGET.file} is ${bytes} bytes, above its budget of ` +
        LOCAL_WIDGET.budget.toLocaleString("en-US"),
    );
  }
  const hash = createHash("sha256").update(html).digest("hex").slice(0, 8);
  return { uri: `ui://designiq-local/${LOCAL_WIDGET.name}-${hash}.html`, html };
}

/** the labels of the notations a modeler opens, in MCP_APP_WIDGETS order: "A, B and C" */
const MODELER_LABELS = ((labels: string[]) => `${labels.slice(0, -1).join(", ")} and ${labels.at(-1) ?? ""}`)(
  MCP_APP_WIDGETS.map((w) => byId(w.notation)?.label ?? w.notation),
);

export function registerWidgetResource(server: McpServer, served: ServedWidget): void {
  const { uri, html } = served;
  registerAppResource(
    server,
    "designIQ modeler",
    uri,
    {
      mimeType: RESOURCE_MIME_TYPE,
      description: `The designIQ modeler widget: ${MODELER_LABELS} models in one modeler`,
    },
    async (requested) => ({
      contents: [
        { uri: requested.toString(), mimeType: RESOURCE_MIME_TYPE, text: html, _meta: { ui: WIDGET_RESOURCE_UI } },
      ],
    }),
  );
}
