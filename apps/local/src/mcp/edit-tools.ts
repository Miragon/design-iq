/**
 * The edit tools (docs/local-designiq-design.md#tools, #text-lane, #op-lane):
 *   edit_text            one exact, unique replacement in a Wardley Map, an Event
 *                        Storming board or a Markdown document (the text lane)
 *   edit_model           operations on a model's ids (the op lane: BPMN and every
 *                        notation the engine registry has an engine for)
 *   describe_operations  the operations edit_model takes for a notation, and its layout modes
 *   layout_model         a diagram tidied, redrawn or repaired, in the modes its notation has
 *   withdraw_dry_run     a dry run the user refused: open modelers stop marking it
 *
 * The op tools' descriptions name the notations they change from the registry
 * and the text lane (domain/edit-lanes.ts), so an engine that lands is named
 * without an edit here.
 *
 * Model-visible: what changed (derived elements, edges, sections; the engine's
 * change lines), the save's sanitized findings (for a decision with what validate
 * adds to the save gate, which their count leaves out), the new version and the folder it
 * acted on (folderLine). Never the file's text, before or after. Every write goes through the write path: path gate, lock,
 * compare-and-set, the save gate with lint "block" unless the caller says "warn".
 */
import { editNotationsOf, type EngineRegistry, layoutModesOf, type ModelLayoutMode } from "@designiq/model-engines";
import { ENGINES } from "@designiq/model-engines/engines";
import { byId, NOTATIONS } from "@designiq/notations";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import {
  type ChangeAnswer,
  describeOperations,
  type EditEngines,
  editModel,
  layoutModel,
} from "../application/edit-model.ts";
import { editText, type EditTextAnswer } from "../application/text-edit.ts";
import { joinWords, modelsWord } from "../domain/edit-lanes.ts";
import { TEXT_LANE } from "../domain/text-edit/types.ts";
import type { ToolContext } from "./context.ts";
import { guarded } from "./errors.ts";
import { rootArg } from "./folder-tools.ts";
import { folderFacts, folderLine, inFolder, pathArg } from "./model-tools.ts";
import { count, modelResult, refusalResult, type ToolResult } from "./results.ts";

const NOTATION_IDS = NOTATIONS.map((n) => n.id) as [string, ...string[]];

/** they replace a model file's bytes: destructive, as a connector directory reads every tool that writes a file */
const WRITE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const baseVersionArg = z
  .string()
  .optional()
  .describe(
    "apply only to this version (get_outline names it, an edit's result too): a newer file is a conflict " +
      "instead of the edit applied again. Use it when a repeated call must not apply twice",
  );
const lintArg = z
  .enum(["block", "warn"])
  .optional()
  .describe("default 'block': a validation error refuses the save. 'warn' saves anyway and reports the findings");
const dryRunArg = z
  .boolean()
  .optional()
  .describe("compute and report without saving; wouldSave says whether the save gate would take it");

const label = (notation: string): string => byId(notation)?.label ?? notation;

/** the layout modes layout_model takes; a notation has some of them (describe_operations names which) */
const LAYOUT_MODES = ["tidy", "redraw", "repair"] as const satisfies readonly ModelLayoutMode[];

/** the notations of `edit` that `registry` gives a layout mode: what layout_model lays out */
export const laidOutOf = (registry: EngineRegistry, edit: readonly string[]): string[] =>
  edit.filter((n) => layoutModesOf(registry, n).length > 0);

/**
 * The op tools' descriptions for a server whose edit_model changes `edit` (the
 * registry's notations) and whose layout_model lays out `layout` (those with a
 * layout mode: DMN has none yet): which notations each serves comes from the
 * lists, the rest is fixed. test/edit-notations.test.ts holds the three to 1,600
 * characters.
 */
export function editToolDescriptions(
  edit: readonly string[],
  layout: readonly string[] = laidOutOf(ENGINES, edit),
): {
  edit_model: string;
  describe_operations: string;
  layout_model: string;
} {
  const changed = joinWords(edit.map(modelsWord));
  return {
    edit_model:
      "designIQ: change a model with operations on its element ids (get_outline lists them) instead of " +
      `rewriting its file; in this version ${changed} (call describe_operations once per notation before its ` +
      "first edit). One " +
      "transaction: refused as a whole when an operation fails or the change adds a validation error (unless " +
      "lint is 'warn'); a file changed meanwhile gets the operations applied again (baseVersion makes it a " +
      "conflict). The answer lists what changed and the save's findings, never the file. " +
      `${joinWords(TEXT_LANE.map(modelsWord))} change with edit_text; a person edits any model in its modeler.`,
    describe_operations:
      `designIQ: the operations edit_model takes for a notation (${changed}): their keys, kinds, examples and ` +
      "layout modes; for another notation, what changes it instead (edit_text, the modeler).",
    layout_model:
      `designIQ: lay out a model's diagram (${joinWords(layout.map(modelsWord))}, in the modes ` +
      "describe_operations names); only the geometry changes. 'tidy' keeps the drawing and removes overlaps (a " +
      "BPMN process's small gaps too); " +
      "'redraw' draws it anew (colours and ids survive, positions do not): only when asked, or for a model " +
      "built from scratch; 'repair' moves no node that has a place: it only draws what has none and re-routes, " +
      "re-seats or turns what links nodes (a board's arrows). edit_model lays out what it changes itself. Saved " +
      "like edit_model.",
  };
}

/** "- a" lines under a heading, or nothing for an empty list */
function listed(heading: string, items: readonly string[]): string[] {
  return items.length > 0 ? [`${heading}:`, ...items.map((i) => `- ${i}`)] : [];
}

/**
 * the save gate's findings as lines; its first names what validate checks besides
 * (a decision's analysis and test cases), which its count leaves out
 */
function saveLines(
  save: { warnings: readonly string[]; errors?: readonly string[]; validateAdds?: string } | undefined,
): string[] {
  if (save === undefined) return [];
  const errors = save.errors ?? [];
  const without = save.validateAdds !== undefined ? ` (without ${save.validateAdds}, which validate adds)` : "";
  return [
    `save gate${without}: ${count(errors.length, "error")}, ${count(save.warnings.length, "warning")}`,
    ...[...errors, ...save.warnings].map((l) => `- ${l}`),
  ];
}

/** an op-lane answer as text: the headline, then what changed */
export function changeText(tool: "edit_model" | "layout_model", out: ChangeAnswer): string {
  if (!out.ok) return `Not applied to ${out.path} (attempt ${out.attempts}): ${out.message}`;
  const verb = tool === "edit_model" ? "Edited" : "Laid out";
  const state = out.dryRun
    ? out.unchanged
      ? "dry run, nothing would change"
      : `dry run, not saved; the save gate ${out.wouldSave ? "would take it" : "would refuse it"}`
    : out.written
      ? "saved"
      : "nothing changed, nothing saved";
  const head =
    `${out.dryRun ? `Dry run on ${out.path}` : `${verb} ${out.path}`} (${label(out.notation)}): ${state}, ` +
    `baseVersion ${out.baseVersion}${out.attempts > 1 ? `, attempt ${out.attempts}` : ""}.`;
  // BPMN's layout score; an engine without one has no line
  const layout = out.layout
    ? [`layout score ${out.layout.score}${out.layout.before !== undefined ? ` (before ${out.layout.before})` : ""}`]
    : [];
  return [
    head,
    ...listed("created", out.created),
    ...listed("changed", out.changed),
    ...listed("renamed", out.renamed),
    ...listed("removed", out.removed),
    ...listed("aliases", out.aliases),
    ...listed("warnings the change added", out.warnings),
    ...listed("notes", out.notes),
    ...listed("drawing", out.drawing),
    ...listed("decision tests", out.tests ?? []),
    ...layout,
    ...saveLines(out.save),
    ...(out.refused !== undefined ? [`refused: ${out.refused}`] : []),
    ...(out.ifDropped !== undefined ? [`while this dry run is open: ${out.ifDropped}`] : []),
  ].join("\n");
}

/** a text-lane answer as text */
export function editTextText(out: Extract<EditTextAnswer, { ok: true }>): string {
  const r = out.report;
  const changed = [
    ...listed("added", r.added),
    ...listed("removed", r.removed),
    ...listed(
      "renamed",
      r.renamed.map((x) => (x.to === "" ? x.from : `${x.from} -> ${x.to}`)),
    ),
    ...listed("edges added", r.edgesAdded),
    ...listed("edges removed", r.edgesRemoved),
  ];
  return [
    `Edited ${out.path} (${label(out.notation)}): saved, baseVersion ${out.baseVersion}` +
      `${out.attempts > 1 ? `, attempt ${out.attempts}` : ""}.`,
    ...(r.section !== undefined ? [`section: ${r.section}`] : []),
    ...(changed.length > 0
      ? changed
      : [
          r.section !== undefined
            ? "no heading changed"
            : "no element, edge or name changed (a position, a comment or a detail of an element)",
        ]),
    ...listed("parse diagnostics the file already had", r.warnings),
    ...saveLines(out.save),
  ].join("\n");
}

export function registerEditTools(server: McpServer, tc: ToolContext): void {
  const { deps } = tc;
  const registry: EngineRegistry = deps.engines.registry ?? ENGINES;
  const engines: EditEngines = { bpmn: deps.engines.bpmn, runner: deps.engines.runner, registry };
  const edit = editNotationsOf(registry);
  const descriptions = editToolDescriptions(edit, laidOutOf(registry, edit));
  const guard = <A>(tool: string, fn: (args: A) => Promise<ToolResult>) =>
    guarded<A>(tool, deps.log, fn, { debug: deps.debug });

  server.registerTool(
    "edit_text",
    {
      title: "Edit a designIQ model's text",
      description:
        "designIQ: replace one exact, unique text in a Wardley Map, an Event Storming board or a Markdown " +
        "document. Take find from get_outline (view element for Wardley and Event Storming, view section for " +
        "Markdown); never guess it. Refused when find occurs nowhere or more than once (the count and where it " +
        "occurs, no text), when it would lose something outside the replaced lines or add a parse problem, or " +
        "for Markdown when it spans sections or changes the heading tree outside its section. The answer lists " +
        "the elements, edges and names it added, removed or renamed, never the text. BPMN changes with edit_model.",
      inputSchema: z.object({
        path: pathArg,
        find: z.string().describe("the exact text to replace, line breaks and spaces included; it must occur once"),
        replace: z.string().describe("the new text"),
        baseVersion: baseVersionArg,
        root: rootArg,
      }),
      annotations: WRITE,
    },
    guard(
      "edit_text",
      async (args: { path: string; find: string; replace: string; baseVersion?: string; root?: string }) => {
        const at = await tc.repoFor("edit_text", { root: args.root, write: true });
        const out = await inFolder(at, () =>
          editText(at.ctx, {
            path: args.path,
            find: args.find,
            replace: args.replace,
            ...(args.baseVersion !== undefined ? { baseVersion: args.baseVersion } : {}),
          }),
        );
        const folder = folderLine(at);
        if (out.ok) {
          deps.log(`edit_text saved ${out.path} in ${at.ctx.repo.root}`);
          return modelResult(editTextText(out) + folder, { ...out, ...folderFacts(at) });
        }
        if ("conflict" in out) return modelResult(out.message + folder, { ...out, ...folderFacts(at) });
        const ids = out.ids && out.ids.length > 0 ? `\nids: ${out.ids.join(", ")}` : "";
        return refusalResult(out.code, `${out.message}${ids}${folder}`, {
          ...(out.count !== undefined ? { count: out.count } : {}),
          ...(out.ids !== undefined ? { ids: out.ids } : {}),
          ...folderFacts(at),
        });
      },
    ),
  );

  server.registerTool(
    "edit_model",
    {
      title: "Edit a designIQ model",
      description: descriptions.edit_model,
      inputSchema: z.object({
        path: pathArg,
        ops: z
          .array(z.looseObject({ op: z.string().describe("the operation (describe_operations lists them)") }))
          .min(1)
          .describe("the operations, applied in their order as one transaction"),
        dryRun: dryRunArg,
        baseVersion: baseVersionArg,
        lint: lintArg,
        root: rootArg,
      }),
      annotations: WRITE,
    },
    guard(
      "edit_model",
      async (args: {
        path: string;
        ops: unknown[];
        dryRun?: boolean;
        baseVersion?: string;
        lint?: "block" | "warn";
        root?: string;
      }) => {
        const at = await tc.repoFor("edit_model", { root: args.root, write: args.dryRun !== true });
        const out = await inFolder(at, () =>
          editModel(at.ctx, engines, {
            path: args.path,
            ops: args.ops,
            ...(args.dryRun !== undefined ? { dryRun: args.dryRun } : {}),
            ...(args.baseVersion !== undefined ? { baseVersion: args.baseVersion } : {}),
            ...(args.lint !== undefined ? { lint: args.lint } : {}),
          }),
        );
        if (out.ok && out.written) deps.log(`edit_model saved ${out.path} in ${at.ctx.repo.root}`);
        return modelResult(changeText("edit_model", out) + folderLine(at), { ...out, ...folderFacts(at) });
      },
    ),
  );

  server.registerTool(
    "describe_operations",
    {
      title: "Describe designIQ edit operations",
      description: descriptions.describe_operations,
      inputSchema: z.object({ notation: z.enum(NOTATION_IDS).describe("the notation (bpmn, dmn, wardley, ...)") }),
      annotations: READ,
    },
    guard("describe_operations", async ({ notation }: { notation: string }) => {
      const out = describeOperations(notation, registry);
      return modelResult(out.text, { ...out });
    }),
  );

  server.registerTool(
    "layout_model",
    {
      title: "Lay out a designIQ model",
      description: descriptions.layout_model,
      inputSchema: z.object({
        path: pathArg,
        mode: z.enum(LAYOUT_MODES),
        expand: z.array(z.string()).optional().describe("redraw: sub-process ids to draw expanded"),
        collapse: z.array(z.string()).optional().describe("redraw: sub-process ids to draw collapsed"),
        dryRun: dryRunArg,
        baseVersion: baseVersionArg,
        lint: lintArg,
        root: rootArg,
      }),
      annotations: WRITE,
    },
    guard(
      "layout_model",
      async (args: {
        path: string;
        mode: ModelLayoutMode;
        expand?: string[];
        collapse?: string[];
        dryRun?: boolean;
        baseVersion?: string;
        lint?: "block" | "warn";
        root?: string;
      }) => {
        const at = await tc.repoFor("layout_model", { root: args.root, write: args.dryRun !== true });
        const out = await inFolder(at, () =>
          layoutModel(at.ctx, engines, {
            path: args.path,
            mode: args.mode,
            ...(args.expand !== undefined ? { expand: args.expand } : {}),
            ...(args.collapse !== undefined ? { collapse: args.collapse } : {}),
            ...(args.dryRun !== undefined ? { dryRun: args.dryRun } : {}),
            ...(args.baseVersion !== undefined ? { baseVersion: args.baseVersion } : {}),
            ...(args.lint !== undefined ? { lint: args.lint } : {}),
          }),
        );
        if (out.ok && out.written) deps.log(`layout_model saved ${out.path} in ${at.ctx.repo.root}`);
        return modelResult(changeText("layout_model", out) + folderLine(at), { ...out, ...folderFacts(at) });
      },
    ),
  );

  server.registerTool(
    "withdraw_dry_run",
    {
      title: "Withdraw a designIQ dry run",
      description:
        "designIQ: drop the last dry run on a model (edit_model or layout_model with dryRun), because the user said " +
        "no or for another reason. While a dry run is open, an editor outside this chat that supports it shows you on " +
        "the model and, in a BPMN process, marks the elements it would change; this takes the marks away. The file " +
        "stays as it is. Not needed after saving the change, or once another dry run on the model answered that it " +
        "would save: both replace the marks. A dry run that is refused or changes nothing leaves the earlier marks.",
      inputSchema: z.object({ path: pathArg, root: rootArg }),
      // it changes what an open modeler marks, never a file of the user's
      annotations: READ,
    },
    guard("withdraw_dry_run", async ({ path, root }: { path: string; root?: string }) => {
      const at = await tc.repoFor("withdraw_dry_run", { root });
      const withdrawn = at.ctx.agent?.withdraw(path) ?? false;
      // a path no dry run can have had is refused as everywhere, or the agent would take the marks for gone; asked
      // last, so that a dry run on a file that is gone meanwhile is withdrawn too
      if (!withdrawn) await inFolder(at, () => at.ctx.store.read(at.ctx.repo, path));
      const text = withdrawn
        ? `Withdrew the dry run on ${path}. The file is unchanged.`
        : `No dry run on ${path} is open in this folder, so there was nothing to withdraw. If the dry run named a ` +
          "root, pass the same one. The file is unchanged.";
      return modelResult(text + folderLine(at), { ok: true, path, withdrawn, text, ...folderFacts(at) });
    }),
  );
}
