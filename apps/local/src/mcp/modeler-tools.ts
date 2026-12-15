/**
 * modeler_state (docs/local-designiq-design.md#tools): the model-visible tool that tells
 * Claude which model each designIQ modeler beside the chat shows now. The user can open
 * other models in a modeler, and after a chat reload a modeler shows the model it showed
 * last, so the open result in the conversation may name another model than the modeler
 * shows; the widget's ui/update-model-context is reported not to reach the model in
 * Claude Desktop (claude-ai-mcp#826), so Claude asks here instead.
 *
 * Input {ids?}: the modeler ids the open_* results named (at most twenty), one line per
 * id in the order given, once each; without ids the five records changed most recently
 * on this computer, from any conversation. An id's line names a newer modeler of the
 * same model that shows another one (domain/modelers.ts newerOf, among the NEWER_SCAN
 * records changed most recently): a host that calls the open again on a chat reload
 * mounts it in that modeler's place while the conversation keeps the first id. It reads the records fresh (ports/modelers.ts),
 * since the modeler's own calls move them in the host's other server process, and stats each
 * record's folder for its designiq.yml: a line whose folder is gone says so instead of naming it
 * as a root, since get_outline would search upward from there to a parent folder's designiq.yml.
 * No folder is resolved and no model file is read. An argument is taken
 * as the open result printed it, a stray space, quotes or the Modeler line's period
 * let go (modelerIdArg); one that is no modeler id then is counted, never echoed. Paths, ids, times (relative in the text, ISO in
 * structuredContent) and folders only. structuredContent repeats the text whole, its
 * header, caveats and closing note included, beside the rows (results.ts: Claude Code
 * hands it to the model instead of the text).
 *
 * Registered only in the mcpb kind with the widget file found and its records (create-server.ts):
 * the plugin kind shows no modeler, and a plugin twin would read Claude Desktop's records
 * as its own.
 */
import { isModelerId } from "@designiq/contracts/modeler";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { contentStateOf } from "../domain/folder.ts";
import {
  type ModelerRecord,
  type ModelerStateRow,
  newerOf,
  noModelerLine,
  stateLine,
  stateRow,
  unknownLine,
} from "../domain/modelers.ts";
import type { ToolContext } from "./context.ts";
import { guarded } from "./errors.ts";
import { modelResult } from "./results.ts";

/** how many ids one call takes */
export const MODELER_IDS_MAX = 20;
/** the longest id argument the schema takes: an id is 14 characters, room for a stray space or quote (modelerIdArg) */
const ID_ARG_MAX = 40;

/**
 * an id argument as the open result printed it: the id, let go of a stray space around it, one pair of quotes or
 * backticks and the Modeler line's period after it ("mdl-7KQ2ZX4WPA."); undefined for anything else
 */
export function modelerIdArg(raw: string): string | undefined {
  const m = /^\s*(?:(["'`])(mdl-[A-Z2-7]{10})\.?\1|(mdl-[A-Z2-7]{10}))\.?\s*$/.exec(raw);
  const id = m?.[2] ?? m?.[3];
  return id !== undefined && isModelerId(id) ? id : undefined;
}
/** how many modelers a call without ids lists */
export const RECENT_MODELERS = 5;
/** how many of the records changed most recently a call with ids looks through for a newer modeler (newerOf) */
export const NEWER_SCAN = 50;

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/**
 * the sentence every answer ends with: a modeler's folder may be another than the one get_outline finds by itself (an
 * open with root, another conversation's modeler), and a path alone would read the model of that name there
 */
const OUTLINE_NOTE =
  "Read a model with get_outline, passing its path and, as root, the folder its line names; never read or print a " +
  "model file yourself.";
/** the same when a line says its folder is gone: that folder is no root to pass */
const OUTLINE_NOTE_GONE =
  "Read a model with get_outline, passing its path and, as root, the folder its line names, unless the line says " +
  "that folder is gone; never read or print a model file yourself.";

export function registerModelerTools(server: McpServer, tc: ToolContext): void {
  const { deps } = tc;
  const modelers = deps.modelers;
  if (modelers === undefined) return;
  const now = deps.now ?? (() => new Date());
  const caseInsensitive = deps.places?.caseInsensitive ?? false;
  /** a record's folder now, when it is no content repository (ModelerStateRow.folder): a stat, nothing resolved */
  const folderOf = (record: ModelerRecord): ModelerStateRow["folder"] => {
    const state = contentStateOf(deps.probe, record.root);
    return state === "present" ? undefined : state === "absent" ? "gone" : "unreadable";
  };

  server.registerTool(
    "modeler_state",
    {
      title: "What the designIQ modelers show",
      description:
        "designIQ modelers: which model each designIQ modeler beside the chat shows now, by the modeler ids the " +
        "open_* results name, or without ids the modelers whose model changed most recently on this computer. The " +
        "user can open other models in a modeler, and after a chat reload a modeler shows the model it showed last, " +
        "so call this before you read, change or discuss the model the user has open. Paths only, never a file's " +
        "text.",
      inputSchema: z.object({
        ids: z
          .array(z.string().max(ID_ARG_MAX))
          .max(MODELER_IDS_MAX)
          .optional()
          .describe(
            "modeler ids from this conversation's open results, such as mdl-7KQ2ZX4WPA; leave out to list the " +
              "modelers whose model changed most recently",
          ),
      }),
      annotations: READ,
    },
    guarded<{ ids?: string[] }>(
      "modeler_state",
      deps.log,
      async ({ ids }) => {
        const at = now();
        const lines: string[] = [];
        const rows: ModelerStateRow[] = [];
        const unknown: string[] = [];
        let invalid = 0;
        const listed = ids === undefined || ids.length === 0 ? "recent" : "ids";
        if (listed === "recent") {
          const recent = modelers
            .latest(RECENT_MODELERS)
            .map((record) => stateRow(record, undefined, folderOf(record)));
          if (recent.length === 0) {
            lines.push(noModelerLine(modelers.count() > 0));
          } else {
            lines.push(
              "The designIQ modelers whose model changed most recently on this computer, newest first, from any " +
                "conversation (ask about this conversation's own by their ids):",
            );
            for (const row of recent) {
              rows.push(row);
              lines.push(stateLine(row, at));
            }
          }
        } else {
          const seen = new Set<string>();
          // read once, when the first known id needs them: a newer modeler of the same model (newerOf)
          let scanned: ModelerRecord[] | undefined;
          const others = (): ModelerRecord[] => (scanned ??= modelers.latest(NEWER_SCAN));
          for (const raw of ids ?? []) {
            // never echoed: only an id's own shape reaches the answer or a file name
            const id = modelerIdArg(raw);
            if (id === undefined) {
              invalid += 1;
              continue;
            }
            if (seen.has(id)) continue;
            seen.add(id);
            const record = modelers.get(id);
            if (record === undefined) {
              unknown.push(id);
              lines.push(unknownLine(id));
            } else {
              const row = stateRow(record, newerOf(record, others(), caseInsensitive), folderOf(record));
              rows.push(row);
              lines.push(stateLine(row, at));
            }
          }
          if (invalid > 0) {
            lines.push(
              invalid === 1
                ? "1 of the ids given is not a modeler id; an id looks like mdl-7KQ2ZX4WPA."
                : `${invalid} of the ids given are not modeler ids; an id looks like mdl-7KQ2ZX4WPA.`,
            );
          }
        }
        lines.push(rows.some((row) => row.folder === "gone") ? OUTLINE_NOTE_GONE : OUTLINE_NOTE);
        const text = lines.join("\n");
        // the text too, as get_outline's: a client that hands the model structuredContent alone keeps every hint
        return modelResult(text, { text, listed, modelers: rows, unknown, invalid });
      },
      { debug: deps.debug },
    ),
  );
}
