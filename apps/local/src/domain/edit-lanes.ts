/**
 * Which tool changes a model of which notation (ADR 0010 decision 6,
 * docs/local-designiq-design.md#per-notation, docs/local-designiq-phase-2.md):
 * the op lane (edit_model, layout_model, describe_operations) for BPMN through
 * bpmn-cli and for every notation @designiq/model-engines/engines registers an
 * engine for (EDIT_NOTATIONS), DMN among them (a decision is also simulated and
 * tested with the decision tools); the text lane (edit_text) for Wardley Maps,
 * Event Storming boards and Markdown documents; a notation in neither (none in
 * today's registry, only a test's shorter list) is edited by a person. A tool
 * asked for a notation it does not serve answers with what to use instead.
 *
 * Every text that names these lists (the server instructions, the tool
 * descriptions, the Claude Desktop extension's description, a refusal) takes
 * them from here, with the words below; test/edit-notations.test.ts holds the
 * plugin's skill and guard to them. Pure.
 */
import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { EDIT_NOTATIONS } from "@designiq/model-engines/engines";
import { byId, NOTATIONS } from "@designiq/notations";

import { withArticle } from "./article.ts";
import { SERVER_TITLE } from "./names.ts";
import { TEXT_LANE } from "./text-edit/types.ts";

/** the notations edit_model and layout_model change: BPMN and every registered engine's */
export { EDIT_NOTATIONS };

/** the open tool of a notation's modeler, if it has one */
export function modelerTool(notation: string): string | undefined {
  return MCP_APP_WIDGETS.find((w) => w.notation === notation)?.tool;
}

/** a notation's models in a sentence: "BPMN processes", "Wardley Maps", "Markdown documents", "boards" */
export function modelsWord(notation: string): string {
  const d = byId(notation);
  if (d === undefined) return `${notation} models`;
  const first = d.label.split(" ")[0]!;
  // a noun that does not carry the notation's name gets it ("process" is a BPMN process)
  return d.noun.plural.toLowerCase().includes(first.toLowerCase()) ? d.noun.plural : `${first} ${d.noun.plural}`;
}

/** one model of a notation in a sentence, with its article: "a BPMN process", "an Event Storming board" */
export function modelWord(notation: string): string {
  const d = byId(notation);
  if (d === undefined) return withArticle(`${notation} model`);
  const first = d.label.split(" ")[0]!;
  return withArticle(
    d.noun.singular.toLowerCase().includes(first.toLowerCase()) ? d.noun.singular : `${first} ${d.noun.singular}`,
  );
}

/** "a", "a and b", "a, b and c" (or with `last` as the last joint) */
export function joinWords(words: readonly string[], last = "and"): string {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`;
}

/** the notations no edit tool changes, given the notations edit_model changes: a person edits them */
export function unedited(edit: readonly string[]): string[] {
  return NOTATIONS.map((n) => n.id).filter(
    (id) => !edit.includes(id) && !(TEXT_LANE as readonly string[]).includes(id),
  );
}

/** "a person edits it in its modeler (open_x)" or what a person uses where there is none */
function personEdits(notation: string): string {
  const tool = modelerTool(notation);
  if (tool) return `a person edits it in its modeler (${tool})`;
  if (notation === "markdown") return "a person edits it in any editor";
  return "a person edits it in a text editor";
}

/** what changes a model of `notation` instead, in one sentence; `edit`: the notations edit_model changes */
export function insteadOf(notation: string, edit: readonly string[] = EDIT_NOTATIONS): string {
  const label = byId(notation)?.label ?? "this notation";
  if (notation === "bpmn") {
    return `edit_model changes a ${label} process (describe_operations lists its operations), and ${personEdits(notation)}.`;
  }
  if (edit.includes(notation)) {
    return `edit_model changes it (describe_operations lists its operations), and ${personEdits(notation)}.`;
  }
  switch (notation) {
    case "dmn":
      return (
        `${label} decisions are read, simulated and tested with get_outline, simulate_decision, analyze_decision ` +
        `and run_decision_tests; ${personEdits(notation)}.`
      );
    case "wardley":
    case "event-storming":
    case "markdown":
      return `edit_text changes it (one exact replacement in the ${label}), and ${personEdits(notation)}.`;
    default:
      return (
        `No tool of ${SERVER_TITLE} changes it: ${personEdits(notation)}` +
        `${modelerTool(notation) ? "" : ", and validate checks it"}.`
      );
  }
}
