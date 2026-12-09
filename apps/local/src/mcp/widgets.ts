/**
 * The MCP-App widget resources of the mcpb kind
 * (docs/local-designiq-design.md#widget-changes, #widget-key): one `ui://` resource
 * per widget file found, its HTML with the boot payload {readonly: false, local:
 * true, widgetKey} put in place of the "__DESIGNIQ_BOOT__" marker, as the Live Host
 * does with its own boot (apps/live-host/src/http/mcp.ts), without a publicUrl,
 * which hides "Open in designIQ". The only resources this server has: no model
 * files, no templates.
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
import { MCP_APP_WIDGETS, type McpAppWidget } from "@designiq/mcp-kit/widgets";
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

/** the marker apps/web leaves in each widget's head, a quoted JS string */
export const BOOT_MARKER = '"__DESIGNIQ_BOOT__"';

export interface ServedWidget {
  readonly widget: McpAppWidget;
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

/** the widgets this process serves: every MCP_APP_WIDGETS row whose file was found and carries the marker */
export function servedWidgets(widgets: WidgetDeps, log: (line: string) => void): ServedWidget[] {
  const literal = bootLiteral(widgets.key);
  return MCP_APP_WIDGETS.flatMap((widget) => {
    const raw = widgets.html.get(widget.file);
    if (raw === undefined) return [];
    if (!raw.includes(BOOT_MARKER)) {
      log(`${widget.file} has no boot marker, so its modeler could not reach this server; not served`);
      return [];
    }
    // a replacer FUNCTION: a replacement string would expand `$` patterns
    const html = raw.replace(BOOT_MARKER, () => literal);
    const hash = createHash("sha256").update(html).digest("hex").slice(0, 8);
    return [{ widget, uri: `ui://designiq-local/${widget.name}-${hash}.html`, html }];
  });
}

export function registerWidgetResources(server: McpServer, served: readonly ServedWidget[]): void {
  for (const { widget, uri, html } of served) {
    const label = byId(widget.notation)?.label ?? widget.notation;
    registerAppResource(
      server,
      `designIQ ${label} modeler`,
      uri,
      { mimeType: RESOURCE_MIME_TYPE, description: `The designIQ ${label} modeler widget` },
      async (requested) => ({
        contents: [
          { uri: requested.toString(), mimeType: RESOURCE_MIME_TYPE, text: html, _meta: { ui: WIDGET_RESOURCE_UI } },
        ],
      }),
    );
  }
}
