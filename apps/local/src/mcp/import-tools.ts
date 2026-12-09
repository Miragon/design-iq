/**
 * import_model (docs/local-designiq-design.md#import): a model file from anywhere on
 * this computer into the models folder of the content repository, by the path the
 * user copied. Both kinds register it. It writes a file but never over one, so its
 * annotations are create_model's: destructive (the user's disk), idempotent (the
 * same file again is "already imported").
 *
 * The answer mirrors create_model's: what landed where, with the counts and the
 * sanitized findings, the outline within its budget and how the user sees the
 * model; structuredContent states every fact of the text. Model-visible: paths,
 * the notation, counts, ids and names, never the file's text. Without a folder the
 * answer is the start answer (the designIQ workspace is never made here). The log
 * names the source and the target, nothing else of the file.
 */
import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { byId } from "@designiq/notations";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { importModel, type ImportResult } from "../application/import.ts";
import { getOutline, type OutlineAnswer } from "../application/outline.ts";
import { SERVER_TITLE } from "../domain/names.ts";
import { OUTLINE_BUDGET, utf8Bytes } from "../domain/outline/index.ts";
import { isRefusal } from "../domain/refusal.ts";
import type { ToolContext } from "./context.ts";
import { guarded, unexpectedLine } from "./errors.ts";
import { rootArg } from "./folder-tools.ts";
import { chosenNote, folderFacts, inFolder, pathArg } from "./model-tools.ts";
import { count, modelResult } from "./results.ts";

/** the outline gets at least this much of its budget, however many findings come before it */
const OUTLINE_FLOOR = OUTLINE_BUDGET / 2;

/** how the user sees the model, per kind: the modeler in the desktop extension, none in a Claude Code plugin */
export function importOpenLine(kind: "mcpb" | "plugin", notation: string): string | undefined {
  const widget = MCP_APP_WIDGETS.find((w) => w.notation === notation);
  if (widget === undefined) return undefined;
  return kind === "mcpb"
    ? `${widget.tool} shows it to the user in the modeler.`
    : `${widget.tool} names it; its modeler shows in Claude Desktop with the ${SERVER_TITLE} desktop extension, not ` +
        "in Claude Code.";
}

/** the lines of an import's answer before the outline: what landed where, what came along, what to do next */
export function importLines(out: ImportResult, open: string | undefined): string[] {
  const label = byId(out.notation)?.label ?? out.notation;
  const noun = byId(out.notation)?.noun.singular ?? "model";
  const counts = `${count(out.errors, "error")}, ${count(out.warnings, "warning")}`;
  const head = out.alreadyImported
    ? `Already imported: ${out.path} in ${out.root} holds the same text as ${out.source} (${label}), so nothing ` +
      `was written: ${counts}.`
    : `Imported ${out.source} as ${out.path} in ${out.root} (${label}): ${counts}.`;
  return [
    head,
    ...(out.taken !== undefined
      ? [
          `${out.taken} is taken in the models folder (another file, or a ${label} model of that name), so the new name is ${out.path}.`,
        ]
      : []),
    ...(out.normalized === true
      ? [
          `${out.path} is written as designIQ writes every ${noun} (one line per element, keys in order, LF line ` +
            "ends), so its bytes differ from the source's; its content is the same.",
        ]
      : []),
    ...out.diagnostics.map((d) => `- ${d}`),
    ...(out.errors > 0
      ? ["With errors, the modeler may not open it; validate lists them, and the user fixes them in the modeler."]
      : []),
    ...(out.tests !== undefined
      ? [`Its test file came along: ${out.tests.source} as ${out.tests.path}; validate runs its cases.`]
      : []),
    ...(out.testsNotImported !== undefined
      ? [`Its test file ${out.testsNotImported.source} did not come along (${out.testsNotImported.code}).`]
      : []),
    ...(out.otherRepo !== undefined
      ? [
          `Note: ${out.source} lies in another designIQ folder, ${out.otherRepo}; to work on its models there ` +
            "instead of on this copy, call use_folder with that folder.",
        ]
      : []),
    ...(open !== undefined ? [open] : []),
  ];
}

export function registerImportTools(server: McpServer, tc: ToolContext): void {
  const { deps } = tc;

  server.registerTool(
    "import_model",
    {
      title: "Import a model file into designIQ",
      description:
        "designIQ: copy a model file from elsewhere on this computer into the content repository's models folder, " +
        "never from a hidden folder or file (a name that starts with a dot), ~/Library or AppData, " +
        "by the absolute path the user copied (BPMN, DMN, Wardley Map, Team Topology, Event Storming, Context Map, " +
        "Value Chain, Markdown, board; a .xml from a BPMN or DMN tool with a path ending in .bpmn or .dmn). Never " +
        "over an existing file: a taken name gets -2 to -99, the same file again is already imported. A .dmn " +
        "brings its <stem>.tests.yaml along. Answers the new path, the validation counts and the outline, never " +
        "the file's text. For a file attached to the chat, ask the user for its path instead of reading it.",
      inputSchema: z.object({
        source: z
          .string()
          .describe(
            "absolute path of the model file to bring in, as the user copied it (macOS Finder: right-click, hold " +
              'Option, "Copy … as Pathname"; Windows Explorer: Shift+right-click, "Copy as path"); "~/" stands ' +
              "for the home folder",
          ),
        path: pathArg
          .optional()
          .describe(
            "repo-relative path of the new model in the models folder; default: the models folder and the " +
              "source's file name. Required for a .xml source (ending in .bpmn or .dmn)",
          ),
        withTests: z.boolean().optional().describe("a .dmn brings its <stem>.tests.yaml along (default true)"),
        root: rootArg,
      }),
      // it writes to the user's disk (destructive, as a connector directory reads it), never over a file, and the
      // same file again is "already imported": a repeat changes nothing
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    guarded(
      "import_model",
      deps.log,
      async ({
        source,
        path,
        withTests,
        root,
      }: {
        source: string;
        path?: string;
        withTests?: boolean;
        root?: string;
      }) => {
        const at = await tc.repoFor("import_model", { root, write: true });
        const out = await inFolder(at, () =>
          importModel(
            at.ctx,
            { source: deps.importSource, probe: deps.probe, home: deps.env.home },
            {
              source,
              ...(path !== undefined ? { path } : {}),
              ...(withTests !== undefined ? { withTests } : {}),
            },
          ),
        );
        tc.folders.remember(at.ctx.repo.root);
        deps.log(
          out.alreadyImported
            ? `import of ${out.source}: ${out.path} in ${out.root} holds it already`
            : `imported ${out.source} as ${out.path} in ${out.root}`,
        );
        const open = importOpenLine(deps.kind, out.notation);
        const before = importLines(out, open).join("\n") + chosenNote(at);
        let outline: OutlineAnswer | undefined;
        let outlineRefused: string | undefined;
        try {
          const reserved = Math.min(utf8Bytes(before) + utf8Bytes("\nOutline:\n"), OUTLINE_FLOOR);
          outline = await getOutline(at.ctx, deps.engines.bpmn, { path: out.path, reserved });
        } catch (e) {
          if (!isRefusal(e)) deps.log(unexpectedLine("import_model outline", e));
          outlineRefused = isRefusal(e) ? e.code : "outline/failed";
        }
        const label = byId(out.notation)?.label ?? out.notation;
        const shown =
          outline !== undefined
            ? `Outline:\n${outline.text}`
            : `No outline: ${out.path} does not read as ${label} (${outlineRefused ?? "outline/failed"}); validate ` +
              "says why.";
        const text = `${before}\n${shown}`;
        return modelResult(text, {
          ...out,
          ...folderFacts(at),
          open: open ?? null,
          outline:
            outline !== undefined
              ? { text: outline.text, truncated: outline.truncated, counts: outline.counts, view: outline.view }
              : null,
          ...(outlineRefused !== undefined ? { outlineRefused } : {}),
        });
      },
      { debug: deps.debug },
    ),
  );
}
