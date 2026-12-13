/**
 * The widget spec of a Miragon renderer: ONE spec for every notation whose
 * editor is a Miragon modeler (wardley, team topology, event storming,
 * context map, value chain). The engine is engines/miragon.ts on the shared
 * widget core: no icon font (the renderers draw inline SVG) but Geist Mono
 * for the key chips, the file-route deep link carrying the canvas selection
 * (?element=), the renderer module loaded by `prepare`. The extras: the
 * Todos card with its canvas badges (handed in by the entry: `todos`, the
 * Live Host's miragon-main.ts) and the legend panel of a notation that has
 * one (legend.ts). The engine mounts into a host carrying the renderer's
 * scope class, as the SPA's editor host does. Evaluating this module leaves
 * the mark `designiq:engine:miragon`; each renderer's own module loads in
 * `prepare`.
 */
import { fileDeepLink } from "@designiq/contracts/deep-link";
import { byId } from "@designiq/notations";

import type { LoadedMiragonRenderer, MiragonRendererSpec } from "@/notations/miragon/spec";

import type { TodosMount, WidgetSpec } from "../core/widget";
import { type MiragonEngine, mountMiragonEngine } from "../engines/miragon";
import { WIDGET_FONT_MONO } from "../font";
import { mountLegend } from "../legend";
import { WIDGET_NOUN } from "./nouns";

performance.mark("designiq:engine:miragon");

export interface MiragonSpecOptions {
  /** the Todos card on the renderer's canvas; absent: none (designIQ local has no tracker) */
  todos?: TodosMount<MiragonEngine>;
}

export function miragonSpec(renderer: MiragonRendererSpec, o: MiragonSpecOptions = {}): WidgetSpec<MiragonEngine> {
  const notation = byId(renderer.id);
  if (!notation) throw new Error(`widget: no notation descriptor for renderer spec '${renderer.id}'`);
  let loaded: LoadedMiragonRenderer | undefined;
  const noun = WIDGET_NOUN[renderer.id] ?? notation.noun.singular;
  return {
    notation: renderer.id,
    noun,
    title: `designIQ ${notation.label} modeler`,
    // the file route, carrying the canvas selection (?element=)
    deepLink: (publicUrl, doc, engine) => fileDeepLink(publicUrl, doc.repo, doc.path, engine.selectedElementId?.()),
    // the shortcuts dialog sets its key chips in Geist Mono (guide §5.6)
    fonts: [WIDGET_FONT_MONO],
    // the engine module is inlined into the bundle, so this resolves in a
    // microtask; a rejection is the "modeler could not start" card (Try again)
    prepare: async () => {
      loaded = await renderer.load();
    },
    engine: (container, readonly, opts) => {
      if (!loaded) throw new Error(`the ${notation.label} renderer is not loaded`);
      return mountMiragonEngine(renderer, loaded, container, readonly, opts);
    },
    // the engine host (engines/host.ts) carries the scope class like the SPA's
    // editor host, for the dev server's vendor-CSS prefix
    host: { className: renderer.canvasClassName },
    extras: ({ app, engine, readonly, chrome, withTodos }) => {
      const legend = renderer.hasLegend
        ? mountLegend(chrome, (body) => loaded?.legend?.(body) ?? (() => {}))
        : undefined;
      // bound BEFORE the first import: the canvas controller re-renders its
      // badges on every `import.done` (incl. the live re-imports); none in
      // designIQ local, which has no tracker
      const todos = withTodos && o.todos ? o.todos(app, engine, { readonly, chrome, noun }) : undefined;
      return {
        // discovery at the read, in parallel with the import; the toggle
        // arrives with the canvas
        onRead: (doc) => todos?.load(doc),
        onDocument: (doc, input) => {
          legend?.onDocument(doc, input);
          todos?.landed(doc);
        },
        destroy: () => {
          todos?.destroy();
          legend?.destroy();
        },
      };
    },
  };
}
