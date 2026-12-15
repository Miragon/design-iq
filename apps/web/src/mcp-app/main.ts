/**
 * The BPMN modeler widget of the Live Host: its sheet and its spec
 * (specs/bpmn.ts) on the shared widget core, with the Todos card and its
 * canvas badges (todos.ts on lib/todo-canvas.ts), which only the Live Host's
 * widgets carry.
 */
import "./styles.css";

import { attachTodoCanvas } from "@/lib/todo-canvas";

import { bootWidget } from "./core/widget";
import { bpmnSpec } from "./specs/bpmn";
import { mountTodos } from "./todos";

bootWidget(
  bpmnSpec({
    todos: (app, engine, opts) => mountTodos(app, (hooks) => attachTodoCanvas(engine.raw as never, hooks), opts),
  }),
);
