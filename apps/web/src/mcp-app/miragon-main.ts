/**
 * The Miragon-renderer widget of the Live Host: ONE entry for every notation
 * whose editor is a Miragon modeler, its spec (specs/miragon.ts) on the shared
 * widget core, with the Todos card and its canvas badges (todos.ts on
 * lib/todo-surface-canvas.ts, the controller the SPA's Miragon editor mounts
 * too), which only the Live Host's widgets carry.
 * The renderer spec rides in through the build-time alias
 * `@/mcp-app/widget-spec` (vite.widget.config.ts miragonWidgetConfig: one
 * single-file bundle per spec — exactly one engine per emitted file is the
 * widgets' whole CSS scoping; the dev server resolves it to widget-spec.dev.ts
 * for `/mcp-app-miragon.html?notation=<id>`).
 */
import "./miragon-styles.css";

import { attachSurfaceTodoCanvas } from "@/lib/todo-surface-canvas";
import { spec } from "@/mcp-app/widget-spec";

import { bootWidget } from "./core/widget";
import { miragonSpec } from "./specs/miragon";
import { mountTodos } from "./todos";

const widget = miragonSpec(spec, {
  todos: (app, engine, opts) =>
    mountTodos(app, (hooks) => attachSurfaceTodoCanvas(engine.modeler.diagram, engine.modeler.elements, hooks), opts),
});
document.title = widget.title;
bootWidget(widget);
