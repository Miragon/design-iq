/**
 * The edit tools of phase 1 (docs/local-designiq-design.md#tools, #text-lane,
 * #op-lane):
 *   edit_text            one exact, unique replacement in a Wardley Map, an Event
 *                        Storming board or a Markdown document (the text lane)
 *   edit_model           operations on a model's ids (the op lane; BPMN in phase 1)
 *   describe_operations  the operations edit_model takes for a notation
 *   layout_model         a BPMN diagram tidied or redrawn
 *
 * Model-visible: what changed (derived elements, edges, sections; the engine's
 * change lines), the save's sanitized findings, the new version and the folder it
 * acted on (folderLine). Never the file's text, before or after. Every write goes through the write path: path gate, lock,
 * compare-and-set, the save gate with lint "block" unless the caller says "warn".
 */
import { byId, NOTATIONS } from "@designiq/notations";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { type ChangeAnswer, describeOperations, editModel, layoutModel } from "../application/bpmn.ts";
import { editText, type EditTextAnswer } from "../application/text-edit.ts";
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

/** "- a" lines under a heading, or nothing for an empty list */
function listed(heading: string, items: readonly string[]): string[] {
  return items.length > 0 ? [`${heading}:`, ...items.map((i) => `- ${i}`)] : [];
}

/** the save gate's findings as lines */
function saveLines(save: { warnings: readonly string[]; errors?: readonly string[] } | undefined): string[] {
  if (save === undefined) return [];
  const errors = save.errors ?? [];
  return [
    `save gate: ${count(errors.length, "error")}, ${count(save.warnings.length, "warning")}`,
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
  const layout = `layout score ${out.layout.score}${out.layout.before !== undefined ? ` (before ${out.layout.before})` : ""}`;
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
    layout,
    ...saveLines(out.save),
    ...(out.refused !== undefined ? [`refused: ${out.refused}`] : []),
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
      description:
        "designIQ: change a model with operations on its element ids (get_outline lists them) instead of " +
        "rewriting its file; in this version BPMN processes (describe_operations lists the operations and their " +
        "keys). One transaction: refused as a whole when an operation fails or the change adds a validation error " +
        "(unless lint is 'warn'); a file that changed meanwhile gets the operations applied again (baseVersion " +
        "makes it a conflict). The answer lists what was created, changed and removed and the save's findings, " +
        "never the file. Wardley Maps, Event Storming boards and Markdown change with edit_text; a person edits " +
        "any model in its modeler.",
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
          editModel(at.ctx, deps.bpmnEngine, {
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
      description:
        "designIQ: the operations edit_model takes for a notation, with their keys, the element kinds and an " +
        "example; for a notation without an editing engine in this version, what changes it instead (edit_text, " +
        "the modeler).",
      inputSchema: z.object({ notation: z.enum(NOTATION_IDS).describe("the notation (bpmn, dmn, wardley, ...)") }),
      annotations: READ,
    },
    guard("describe_operations", async ({ notation }: { notation: string }) => {
      const out = describeOperations(notation);
      return modelResult(out.text, { ...out });
    }),
  );

  server.registerTool(
    "layout_model",
    {
      title: "Lay out a designIQ model",
      description:
        "designIQ: lay out a model's diagram; only the geometry changes. In this version BPMN processes: 'tidy' " +
        "keeps the drawing and only removes overlaps and small gaps; 'redraw' draws the whole diagram anew " +
        "(colours and ids survive, positions do not), so redraw only when asked, or for a process built from " +
        "scratch. edit_model lays out what it changes by itself. Saved like edit_model.",
      inputSchema: z.object({
        path: pathArg,
        mode: z.enum(["tidy", "redraw"]),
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
        mode: "tidy" | "redraw";
        expand?: string[];
        collapse?: string[];
        dryRun?: boolean;
        baseVersion?: string;
        lint?: "block" | "warn";
        root?: string;
      }) => {
        const at = await tc.repoFor("layout_model", { root: args.root, write: args.dryRun !== true });
        const out = await inFolder(at, () =>
          layoutModel(at.ctx, deps.bpmnEngine, {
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
}
