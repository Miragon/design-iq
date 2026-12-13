/**
 * The specs of designIQ local's one widget (mcp-app-local.html, local-main.ts):
 * one per notation a designIQ modeler opens, each behind import(). The
 * single-file build inlines every spec module with its engine, but evaluates
 * one only when a model of its notation loads first (core/lifecycle.ts
 * prepare): opening a BPMN model never evaluates dmn-js or a Miragon
 * renderer. A Miragon spec comes back with its renderer module loaded
 * (WidgetSpec.prepare), so the lifecycle mounts it synchronously after.
 * No spec here mounts the Todos card: designIQ local has no tracker
 * (the arch rule local-widget-carries-no-todos keeps todos.ts out).
 * The arch rule local-widget-engines-load-lazily keeps every engine behind
 * these imports: one static import of a spec would evaluate its engine at
 * boot, with a green build.
 *
 * DOM-free at import and Node-loadable (relative `.ts` imports, the renderer
 * registry is Node-loadable too): test/widget-local-kit.test.ts reads the
 * table without loading a spec.
 */
import { MIRAGON_RENDERERS } from "../notations/miragon/index.ts";
import type { WidgetSpec } from "./core/widget.ts";

/** notation id → its spec, its module evaluated (and a Miragon renderer loaded) on the first call */
export const LOCAL_SPECS: Readonly<Record<string, () => Promise<WidgetSpec>>> = {
  bpmn: () => import("./specs/bpmn.ts").then((m) => m.bpmnSpec({}) as unknown as WidgetSpec),
  dmn: () => import("./specs/dmn.ts").then((m) => m.dmnSpec as unknown as WidgetSpec),
  ...Object.fromEntries(
    MIRAGON_RENDERERS.map((renderer) => [
      renderer.id,
      () =>
        import("./specs/miragon.ts").then(async (m) => {
          const spec = m.miragonSpec(renderer, {});
          await spec.prepare?.();
          return spec as unknown as WidgetSpec;
        }),
    ]),
  ),
};

/**
 * The kit's spec(notation) (core/widget.ts WidgetKit): each notation's spec
 * once, the same promise for every ask while it loads; a load that failed is
 * forgotten, so the card's Try again loads the module once more.
 */
export function localSpecs(
  table: Readonly<Record<string, () => Promise<WidgetSpec>>> = LOCAL_SPECS,
): (notation: string) => Promise<WidgetSpec> {
  const loading = new Map<string, Promise<WidgetSpec>>();
  return (notation) => {
    const known = loading.get(notation);
    if (known) return known;
    const load = Object.hasOwn(table, notation) ? table[notation] : undefined;
    if (!load) return Promise.reject(new Error(`No designIQ modeler opens ${notation}.`));
    const spec = load();
    loading.set(notation, spec);
    spec.catch(() => {
      if (loading.get(notation) === spec) loading.delete(notation);
    });
    return spec;
  };
}
