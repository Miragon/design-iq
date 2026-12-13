/**
 * designIQ local's one widget (mcp-app-local.html, ADR 0010): a modeler of
 * every notation the Live Host's seven widgets show, in one single-file
 * bundle that only designIQ local serves. The engine follows the model on
 * screen: the notation of each model path (modelerNotationOf, the rule the
 * server's checks use) picks the spec, whose module local-kit.ts loads on
 * first use (bootWidgetKit, core/widget.ts). The sheet carries every
 * engine's styles once, the renderer sheets scoped as the SPA scopes them
 * (vite.widget.config.ts localWidgetConfig). The inlined faces of every
 * engine are rescued at boot: the icon fonts of bpmn-js and dmn-js and
 * Geist Mono beside Geist, so the first read waits for them as in each Live
 * Host widget.
 */
import "./local-styles.css";

import { modelerNotationOf } from "@designiq/mcp-kit/widgets";

import { bootWidgetKit } from "./core/widget.ts";
import { WIDGET_FONT_MONO } from "./font.ts";
import { localSpecs } from "./local-kit.ts";
import { WIDGET_NOUN } from "./specs/nouns.ts";

bootWidgetKit({
  notationOf: modelerNotationOf,
  spec: localSpecs(),
  nounOf: (notation) => WIDGET_NOUN[notation] ?? "model",
  fonts: ["bpmn", "dmn", WIDGET_FONT_MONO],
});
