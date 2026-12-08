/**
 * get_outline (docs/local-designiq-design.md#tools, #outline-budget): one model of
 * any notation as compact text within a budget, never its file. The view argument
 * mirrors OutlineView (domain/outline/types.ts). Model-visible: the outline text
 * and the line naming its folder, within the budget, and in structuredContent the
 * same text with its counts, the view, the version and the folder. Only two views
 * carry file text, both bounded: one Markdown section per call (view section,
 * paged at 8 KB) and one Wardley or Event Storming element's own DSL lines (view
 * element).
 */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { getOutline } from "../application/outline.ts";
import { type OutlineView, utf8Bytes } from "../domain/outline/index.ts";
import type { ToolContext } from "./context.ts";
import { guarded } from "./errors.ts";
import { rootArg } from "./folder-tools.ts";
import { folderFacts, folderLine, inFolder, outsideNote, pathArg } from "./model-tools.ts";
import { modelResult } from "./results.ts";

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const idArg = z.string().min(1).describe("an element id (or a unique name) from the overview");

/** OutlineView as an input shape */
export const viewArg = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("overview") }).describe("the whole model, summarised to the budget (the default)"),
    z
      .object({ kind: z.literal("element"), id: idArg })
      .describe(
        "one element in its context; for Wardley and Event Storming also its own DSL line or lines, the exact " +
          "find for edit_text",
      ),
    z
      .object({
        kind: z.literal("around"),
        id: idArg,
        depth: z.number().int().optional().describe("hops from the element, 1 to 3 (default 1)"),
      })
      .describe("an element and its neighbours"),
    z
      .object({ kind: z.literal("scope"), id: idArg })
      .describe("what a container holds: a lane, pool, sub-process, group, team, context or Markdown section"),
    z
      .object({ kind: z.literal("find"), text: z.string().describe("the text, case-insensitive") })
      .describe("the elements whose id, name or type contains a text"),
    z
      .object({
        kind: z.literal("rules"),
        from: z.number().int().optional().describe("first rule, 1-based"),
        to: z.number().int().optional().describe("last rule, inclusive"),
      })
      .describe("DMN: a range of the decision table's rules"),
    z
      .object({
        kind: z.literal("section"),
        id: z.string().min(1).describe("the section id from the overview (s1, s2, ...)"),
        page: z.number().int().optional().describe("1-based, 8 KB per page (default 1)"),
      })
      .describe("Markdown: the text of one section, the exact find for edit_text"),
  ])
  .optional()
  .describe('one view of the model; default {"kind":"overview"}. A cut result ends in "+N more" naming the view');

/** `line` ("\n…") after an outline's header and version line, so the pointer to the rest ("+N more …") stays last */
function afterVersion(text: string, line: string): string {
  const first = text.indexOf("\n");
  const second = first === -1 ? -1 : text.indexOf("\n", first + 1);
  return second === -1 ? text + line : text.slice(0, second) + line + text.slice(second);
}

export function registerOutlineTools(server: McpServer, tc: ToolContext): void {
  const { deps } = tc;

  server.registerTool(
    "get_outline",
    {
      title: "Get a designIQ model outline",
      description:
        "designIQ: one model of any notation (BPMN process, DMN decision, Wardley Map, Team Topology, Event " +
        "Storming board, Context Map, Value Chain, Markdown document, board) as a compact outline within a " +
        "budget, never its file: elements with ids, names, links and counts (a DMN decision as a rule grid, a " +
        "Markdown document as its section tree). Views: element, around, scope, find, rules (DMN), section " +
        "(Markdown). The ids are what edit_model addresses; view element (Wardley, Event Storming) and view " +
        "section (Markdown) give edit_text its exact find. Names the version edit_text and edit_model take as " +
        "baseVersion.",
      inputSchema: z.object({ path: pathArg, view: viewArg, root: rootArg }),
      annotations: READ,
    },
    guarded(
      "get_outline",
      deps.log,
      async ({ path, view, root }: { path: string; view?: OutlineView; root?: string }) => {
        const at = await tc.repoFor("get_outline", { root });
        // the folder line after the header and the version line, the note at the end: both within the budget
        const folder = folderLine(at);
        const note = outsideNote(at);
        const reserved = utf8Bytes(folder + note);
        const out = await inFolder(at, () =>
          getOutline(at.ctx, deps.engines.bpmn, view !== undefined ? { path, view, reserved } : { path, reserved }),
        );
        const text = afterVersion(out.text, folder) + note;
        return modelResult(text, { ...out, text, ...folderFacts(at), outsideRoots: at.outsideRoots });
      },
      { debug: deps.debug },
    ),
  );
}
