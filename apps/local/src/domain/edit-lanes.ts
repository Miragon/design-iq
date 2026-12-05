/**
 * Which tool changes a model of which notation in phase 1 (ADR 0010 decision
 * 6, docs/local-designiq-design.md#per-notation): the op lane (edit_model,
 * layout_model, describe_operations) for BPMN through bpmn-cli; the text lane
 * (edit_text) for Wardley Maps, Event Storming boards and Markdown documents;
 * DMN read, simulated and tested by Claude and edited by a person; the other
 * structured notations get their engines in phase 2. A tool asked for a
 * notation it does not serve answers with what to use instead. Pure.
 */
import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { byId } from "@designiq/notations";

/** the notations edit_model and layout_model change in phase 1 */
export const OP_LANE: readonly string[] = ["bpmn"];

/** the open tool of a notation's modeler, if it has one */
export function modelerTool(notation: string): string | undefined {
  return MCP_APP_WIDGETS.find((w) => w.notation === notation)?.tool;
}

/** "a person edits it in its modeler (open_x)" or what a person uses where there is none */
function personEdits(notation: string): string {
  const tool = modelerTool(notation);
  if (tool) return `a person edits it in its modeler (${tool})`;
  if (notation === "markdown") return "a person edits it in any editor";
  return "a person edits it in a text editor, and validate checks it";
}

/** what changes a model of `notation` instead, in one sentence */
export function insteadOf(notation: string): string {
  const label = byId(notation)?.label ?? "this notation";
  switch (notation) {
    case "bpmn":
      return `edit_model changes a ${label} process (describe_operations lists its operations), and ${personEdits(notation)}.`;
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
      return `Its editing engine comes in phase 2; until then ${personEdits(notation)}.`;
  }
}
