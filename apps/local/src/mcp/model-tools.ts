/**
 * The notation-generic model tools of phase 1 that the use-cases already answer
 * (docs/local-designiq-design.md#tools): list_models, validate and create_model.
 * Model-visible: paths, names, one-line summaries, counts and sanitized diagnostics,
 * never file text. Every result names the folder it acted on (folderLine), refusals
 * inside it included (inFolder).
 */
import { folderLineText } from "@designiq/contracts/modeler";
import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { byExtension, byId, NOTATIONS } from "@designiq/notations";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { createModel, listModels, type ListModelsResult } from "../application/models.ts";
import { validateModels } from "../application/validate.ts";
import { LIST_MODELS_CAP } from "../domain/model-list.ts";
import { oneLine } from "../domain/modelers.ts";
import { isRefusal, Refusal } from "../domain/refusal.ts";
import { diagnosticLine } from "../domain/sanitize.ts";
import type { ResolvedRepo, ToolContext } from "./context.ts";
import { guarded } from "./errors.ts";
import { rootArg } from "./folder-tools.ts";
import { count, modelResult, type ToolResult } from "./results.ts";

const NOTATION_IDS = NOTATIONS.map((n) => n.id) as [string, ...string[]];

export const pathArg = z
  .string()
  .describe('repo-relative model path, exactly as list_models gives it (e.g. "processes/order-to-cash.bpmn")');

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** the sentence a read adds when the repository lies outside every root the client offered (the root on one line) */
export function outsideNote(at: ResolvedRepo): string {
  return at.outsideRoots
    ? `\nNote: ${oneLine(at.ctx.repo.root)} lies outside every folder this client offered as a root.`
    : "";
}

/**
 * The line that names the folder a result acted on (every model-visible result of a
 * folder names it, docs/local-designiq-design.md#folder-detection), with how designIQ
 * chose it when nobody named one: rule e, the only recent folder. A root that holds a
 * control character or a line separator shows as a JSON string (oneLine), so the line
 * stays one line. Its words are @designiq/contracts/modeler's (folderLineText): a modeler
 * whose open result names no record reads the model from this folder (folderOf).
 */
export function folderLine(at: ResolvedRepo): string {
  return `\n${folderLineText(oneLine(at.ctx.repo.root), at.via === "e")}`;
}

/** the folder line of a result whose first line names its folder already: only for a folder rule e chose */
export function chosenNote(at: ResolvedRepo): string {
  return at.via === "e" ? folderLine(at) : "";
}

/** what structuredContent says of the folder line: the root, and `via: "e"` for a folder rule e chose */
export function folderFacts(at: ResolvedRepo): { root: string; via?: "e" } {
  return { root: at.ctx.repo.root, ...(at.via === "e" ? { via: "e" as const } : {}) };
}

/** a refusal inside the folder names it too: the folder line after its message, the folder in its facts */
export async function inFolder<T>(at: ResolvedRepo, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (!isRefusal(e)) throw e;
    throw new Refusal(e.code, `${e.message}${folderLine(at)}`, e.widgetMessage, { ...e.facts, ...folderFacts(at) });
  }
}

/** how list_models' "+N more" line names an argument that narrows the list */
const NARROW_WORDS = {
  notation: "notation",
  folder: "folder (a folder inside the models folder, as these paths give it)",
} as const;

/**
 * list_models' "+N more" line: how many models it left out, where they lie (the
 * folders one level below the list's folder, the models directly in it first), the
 * `after` that lists them, and what would narrow the list, only what would shorten it
 */
function moreLine(listed: ListModelsResult): string {
  const named = listed.moreIn ?? [];
  const elsewhere = listed.moreElsewhere;
  const where = [
    ...named.map((f) =>
      f.direct
        ? `${f.models} directly in ${f.folder === listed.modelsFolder ? "the models folder" : f.folder}`
        : `${f.models} in ${f.folder}`,
    ),
    // none named when the first folder's name alone is longer than LIST_MORE_CHARS
    ...(elsewhere
      ? [
          named.length > 0
            ? `and ${elsewhere.models} in ${count(elsewhere.folders, "other folder")}`
            : `${elsewhere.models} in ${count(elsewhere.folders, "folder")}`,
        ]
      : []),
  ];
  const narrow = (listed.narrowWith ?? []).map((n) => NARROW_WORDS[n]);
  return (
    `+${listed.more} more: ${where.join(", ")}. Continue with after "${listed.next}" (the last path shown)` +
    `${narrow.length > 0 ? `, or narrow the list with ${narrow.join(", or with ")}` : ""}.`
  );
}

interface ListModelsArgs {
  notation?: string;
  folder?: string;
  after?: string;
  root?: string;
}

export function registerModelTools(server: McpServer, tc: ToolContext): void {
  const { deps } = tc;
  const guard = <A>(tool: string, fn: (args: A) => Promise<ToolResult>) =>
    guarded<A>(tool, deps.log, fn, { debug: deps.debug });

  server.registerTool(
    "list_models",
    {
      title: "List designIQ models",
      description:
        "designIQ: list the models of the content repository (every notation, or one; the whole models folder, or " +
        "one folder in it): path, notation, the model's name, a one-line summary and its validation counts, by " +
        `path. At most ${LIST_MODELS_CAP}; then how many more and in which folders, to continue with after or to ` +
        "narrow with notation or folder. No file contents.",
      inputSchema: z.object({
        notation: z.enum(NOTATION_IDS).optional().describe("only this notation"),
        folder: z
          .string()
          .optional()
          .describe(
            "only this folder and the folders below it: repo-relative, inside the models folder, as list_models' " +
              'paths give it (e.g. "processes/sales")',
          ),
        after: z
          .string()
          .optional()
          .describe(
            "only the models after this path, by path: the last path a list showed (its next), to continue a list " +
              "that left models out",
          ),
        root: rootArg,
      }),
      annotations: READ,
    },
    guard("list_models", async ({ notation, folder, after, root }: ListModelsArgs) => {
      const at = await tc.repoFor("list_models", { root });
      const listed = await inFolder(at, () =>
        listModels(at.ctx, {
          ...(notation !== undefined ? { notation } : {}),
          ...(folder !== undefined ? { folder } : {}),
          ...(after !== undefined ? { after } : {}),
        }),
      );
      const scope = `${notation ? ` (${notation})` : ""}${listed.folder !== undefined ? ` below ${listed.folder}` : ""}`;
      const first = listed.more > 0 ? `the first ${listed.shown} by path` : "";
      const range =
        listed.after !== undefined
          ? `; ${listed.shown + listed.more} of them after ${listed.after}${first ? `, ${first}` : ""}`
          : first
            ? `; ${first}`
            : "";
      const head =
        `${count(listed.total, "model")}${scope} in ${listed.root} (models folder "${listed.modelsFolder}")` + range;
      const lines = listed.models.map(
        (m) =>
          `- ${m.path} (${m.notation})${m.name !== null ? ` "${m.name}"` : ""}: ${m.summary}; ` +
          `${count(m.errors, "error")}, ${count(m.warnings, "warning")}`,
      );
      const notes = [
        ...(listed.more > 0 ? [moreLine(listed)] : []),
        ...(listed.refused !== undefined ? [`The models folder is not read: it ${listed.refused}.`] : []),
        ...(listed.duplicates > 0
          ? [
              `${count(listed.duplicates, "file")} left out: same notation and stem as a listed model (validate names them).`,
            ]
          : []),
      ];
      const text =
        [`${head}${lines.length > 0 ? ":" : "."}`, ...lines, ...notes].join("\n") + chosenNote(at) + outsideNote(at);
      return modelResult(text, { ...listed, ...folderFacts(at), outsideRoots: at.outsideRoots });
    }),
  );

  server.registerTool(
    "validate",
    {
      title: "Validate designIQ models",
      description:
        "designIQ: validate one model or every model of the content repository with the platform validator " +
        "(structure, diagram coverage, references between models, the schema of the JSON notations), plus each DMN " +
        "decision's analysis and test cases. Findings come as rule id, file, line and element ids, without quoted " +
        "source; at most 20, then a count.",
      inputSchema: z.object({
        path: pathArg.optional().describe("one model (repo-relative, as list_models gives it); omit for all"),
        root: rootArg,
      }),
      annotations: READ,
    },
    guard("validate", async ({ path, root }: { path?: string; root?: string }) => {
      const at = await tc.repoFor("validate", { root });
      const out = await inFolder(at, () => validateModels(at.ctx, path !== undefined ? { path } : {}));
      const cases = out.decisionCases
        ? `; decision tests: ${out.decisionCases.run} run, ${out.decisionCases.failed} failed` +
          (out.decisionCases.notRun !== undefined ? `, ${out.decisionCases.notRun} not run` : "")
        : "";
      const head =
        `Validated ${count(out.checked, "model")} in ${out.root}: ${count(out.errors, "error")}, ` +
        `${count(out.warnings, "warning")}${cases}.`;
      const lines = out.diagnostics.map((d) => `- ${d.severity} ${d.file}: ${diagnosticLine(d)}`);
      const more =
        out.more > 0
          ? [`+${out.more} more${path === undefined ? " (validate one path to see its findings)" : ""}`]
          : [];
      const text = [head, ...lines, ...more].join("\n") + chosenNote(at) + outsideNote(at);
      return modelResult(text, { ...out, ...folderFacts(at), outsideRoots: at.outsideRoots });
    }),
  );

  server.registerTool(
    "create_model",
    {
      title: "Create a designIQ model",
      description:
        "designIQ: create a new model of any notation from its blank template; the path's extension picks the " +
        `notation (${NOTATIONS.map((n) => n.extensions.join("/")).join(", ")}). Never over an existing file; the ` +
        "file must lie in the models folder. Answers the path, the notation and the validation counts.",
      inputSchema: z.object({
        path: pathArg.describe('repo-relative path of the new model, e.g. "processes/invoice-approval.bpmn"'),
        title: z.string().optional().describe("the model's title (default: the file name)"),
        root: rootArg,
      }),
      // it writes to the user's disk (destructive, as a connector directory reads it), never over a file, so a repeat
      // changes nothing
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    guard("create_model", async ({ path, title, root }: { path: string; title?: string; root?: string }) => {
      const at = await tc.repoFor("create_model", { root, write: true });
      const created = await inFolder(at, () => createModel(at.ctx, title !== undefined ? { path, title } : { path }));
      const label = byId(created.notation)?.label ?? created.notation;
      const widget = MCP_APP_WIDGETS.find((w) => w.notation === byExtension(created.path)?.id);
      const text =
        [
          `Created ${created.path} (${label}) in ${at.ctx.repo.root}: ${count(created.errors, "error")}, ` +
            `${count(created.warnings, "warning")}.`,
          ...created.diagnostics.map((d) => `- ${d}`),
          ...(widget ? [`${widget.tool} shows it to the user in the modeler.`] : []),
        ].join("\n") + chosenNote(at);
      deps.log(`created ${created.path} in ${at.ctx.repo.root}`);
      return modelResult(text, { ...created, ...folderFacts(at) });
    }),
  );
}
