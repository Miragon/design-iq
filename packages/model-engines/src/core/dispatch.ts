/**
 * edit_model and layout_model for every notation: BPMN to its own use-cases
 * (bpmn/edit.ts, bpmn-cli in the engine handed in), a notation with a registered
 * engine through the ChangeRunner and the gate (core/gate.ts) on the shared loop
 * (core/change.ts), any other notation `edit-model/no-engine` and a path of none
 * `path/not-a-model`. An edit's attempt then runs the behaviour step
 * (core/behaviour.ts): what the change does to a decision's stored test cases,
 * when the io keeps them. The registry is an argument: '.' imports no engine,
 * './engines' holds them (only designIQ local imports it).
 */
import { AppError } from "@designiq/http-kit";
import { byExtension, byId } from "@designiq/notations";
import type { ModelLayoutMode, ToolWords } from "@miragon/modeler-operations";

import { type ChangeOptions, editProcess, layoutProcess } from "../bpmn/edit.ts";
import type { BpmnEngineRunner } from "../bpmn/tasks.ts";
import { behaviourStep } from "./behaviour.ts";
import { changeModel, type ChangeTool, type ModelEditIo, type ModelEditResult } from "./change.ts";
import { gatedApply, type GateTask, lf } from "./gate.ts";
import { engineFor, type EngineRegistry, layoutModesOf, type RegisteredEngine } from "./registry.ts";
import { type ChangeRunner, InlineRunner } from "./runner.ts";

export interface ModelChangeOptions extends ChangeOptions {
  /** the registered engines ('./engines' ENGINES); BPMN is never in it */
  registry: EngineRegistry;
  /** the host's tool names, for a registered engine's words (BPMN's texts keep the Live Host's, bpmn/edit.ts) */
  words: ToolWords;
  /** where a registered engine runs: an InlineRunner over `registry` unless one is handed in */
  runner?: ChangeRunner;
}

export interface ModelLayoutRequest {
  mode: ModelLayoutMode;
  /** BPMN redraw: sub-processes to draw expanded */
  expand?: string[];
  /** BPMN redraw: sub-processes to draw collapsed */
  collapse?: string[];
}

/** a model's io with the BPMN engine, which a BPMN path runs on */
export type ModelEditIoWithEngine = ModelEditIo & { engine: BpmnEngineRunner };

const labelOf = (notation: string): string => byId(notation)?.label ?? notation;

/**
 * The engine registered for the path's notation. A path of no notation is
 * `path/not-a-model`, a notation without an engine `edit-model/no-engine`: the
 * codes designIQ local answers both with (its own words stay its own).
 */
function registered(registry: EngineRegistry, path: string): { notation: string; engine: RegisteredEngine } {
  const notation = byExtension(path)?.id;
  if (notation === undefined) {
    throw new AppError("path/not-a-model", `${path} is not a model file of a registered notation`, {
      status: 400,
      expose: true,
    });
  }
  const engine = engineFor(registry, notation);
  if (engine === undefined) {
    throw new AppError(
      "edit-model/no-engine",
      `no editing engine changes ${labelOf(notation)} models in this version`,
      {
        status: 400,
        expose: true,
      },
    );
  }
  return { notation, engine };
}

/** a registered engine's change on the shared loop: refs read once, every attempt through the gate, an edit's through the behaviour step */
async function changeWithEngine(
  io: ModelEditIo,
  path: string,
  tool: ChangeTool,
  { notation, engine }: { notation: string; engine: RegisteredEngine },
  task: GateTask,
  options: ModelChangeOptions,
): Promise<ModelEditResult> {
  const refs = await io.refs?.();
  const runner = options.runner ?? new InlineRunner(options.registry);
  return changeModel(
    io,
    path,
    tool,
    async (text, context) => {
      const applied = await gatedApply(text, {
        notation,
        engine,
        runner,
        task,
        path: context.path,
        lint: context.lint,
        ...(context.modelIds ? { modelIds: context.modelIds } : {}),
        ...(refs ? { refs } : {}),
        words: options.words,
        ...(options.owner !== undefined ? { owner: options.owner } : {}),
      });
      return task.kind === "apply"
        ? behaviourStep(io, { notation, path: context.path, before: lf(text), applied })
        : applied;
    },
    { ...options, prefix: `${notation}-edit`, words: options.words },
  );
}

/** `ops`: the notation's batch (an array of {op, ...}); checked by its engine */
export async function editModel(
  io: ModelEditIoWithEngine,
  path: string,
  ops: unknown,
  options: ModelChangeOptions,
): Promise<ModelEditResult> {
  if (byExtension(path)?.id === "bpmn") return editProcess(io, path, ops, options);
  const target = registered(options.registry, path);
  if (!Array.isArray(ops)) {
    throw new AppError(`${target.notation}-edit/usage`, "`ops` is an array of operations ({op, ...})", {
      status: 400,
      expose: true,
    });
  }
  return changeWithEngine(io, path, "edit", target, { kind: "apply", ops }, options);
}

/** a mode `notation` does not have; a notation whose engine has none says so */
const noMode = (notation: string, mode: string, modes: readonly string[]): AppError =>
  new AppError(
    "layout-model/mode",
    modes.length === 0
      ? `${labelOf(notation)} has no layout modes in this version, so no layout mode '${mode}'`
      : `${labelOf(notation)} has no layout mode '${mode}'; its modes: ${modes.join(", ")}`,
    {
      status: 400,
      expose: true,
    },
  );

/** a layout in one of the notation's modes */
export async function layoutModel(
  io: ModelEditIoWithEngine,
  path: string,
  request: ModelLayoutRequest,
  options: ModelChangeOptions,
): Promise<ModelEditResult> {
  if (byExtension(path)?.id === "bpmn") {
    const mode = request.mode;
    if (mode === "repair") throw noMode("bpmn", mode, layoutModesOf(options.registry, "bpmn"));
    return layoutProcess(io, path, { ...request, mode }, options);
  }
  const target = registered(options.registry, path);
  if (request.expand?.length || request.collapse?.length) {
    throw new AppError(
      "layout-model/usage",
      `\`expand\` and \`collapse\` draw BPMN sub-processes; a ${labelOf(target.notation)} has none`,
      { status: 400, expose: true },
    );
  }
  if (!target.engine.layoutModes.includes(request.mode)) {
    throw noMode(target.notation, request.mode, target.engine.layoutModes);
  }
  return changeWithEngine(io, path, "layout", target, { kind: "layout", mode: request.mode }, options);
}
