/**
 * The server instructions designIQ local sends at initialize: what it is, which tool
 * for which task, and the sentence that keeps Claude's own file tools off model
 * files, which carries the hard rule where no guard hook runs (ADR 0010 decision 2,
 * layer 2). It names no app-only tool, and the open_* tools exist in both kinds (their
 * result says whether a modeler can show). One text per kind: the mcpb kind, which keeps
 * the modelers' records, adds what the open result's Modeler line means and when to ask
 * `modeler_state` (INSTRUCTIONS_WITH_MODELERS); the plugin kind shows no modeler and
 * gets the text without it (INSTRUCTIONS).
 *
 * It names every model-visible tool by the task it serves; test/server.test.ts pins
 * every name in each kind's text against that kind's tools/list. Which notation
 * changes with which tool is generated from the registry and the text lane
 * (domain/edit-lanes.ts), so an engine that lands is named here without an edit.
 */
import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { byId } from "@designiq/notations";

import { EDIT_NOTATIONS, joinWords, modelerTool, modelsWord, modelWord, unedited } from "../domain/edit-lanes.ts";
import { SERVER_TITLE } from "../domain/names.ts";
import { TEXT_LANE } from "../domain/text-edit/types.ts";

const OPEN_TOOLS = MCP_APP_WIDGETS.map((w) => `\`${w.tool}\` (${byId(w.notation)?.label ?? w.notation})`).join(", ");

/**
 * "To change a model, by notation: ...": which tool changes which notation, from
 * the notations edit_model changes (`edit`) and the text lane. Mode words stay
 * out of backticks: a backticked word is a tool or an argument (server.test.ts).
 */
function changeParagraph(edit: readonly string[]): string {
  const rest = unedited(edit);
  const byModeler = rest.filter((n) => n !== "dmn" && modelerTool(n) !== undefined);
  const byText = rest.filter((n) => n !== "dmn" && modelerTool(n) === undefined);
  const decisions = edit.includes("dmn")
    ? "A DMN decision is also tried with `simulate_decision`, `analyze_decision` and `run_decision_tests`; " +
      "people edit its test cases in the modeler. Try a DMN edit as a dry run (`dryRun`) first: a change that " +
      "turns a stored test case red is refused, its dry run too, naming the cases and the accept op to send. " +
      "Show the user those lines and send the accept op only after a dry run and the user's yes; the case stays " +
      "red until a person updates it in the modeler. Never write a case's expected value yourself."
    : "A DMN decision is read with `get_outline` and tried with `simulate_decision`, `analyze_decision` and " +
      "`run_decision_tests`; people edit it and its test cases in the modeler.";
  const others = [
    ...(byModeler.length > 0 ? [`${joinWords(byModeler.map(modelsWord))} are edited by people, in the modeler`] : []),
    ...(byText.length > 0
      ? [`${joinWords(byText.map(modelWord), "or")} is edited in a text editor and checked with \`validate\``]
      : []),
  ];
  return [
    `To change a model, by notation: ${joinWords(edit.map(modelWord), "or")} with \`edit_model\`, operations on ` +
      "its element ids (`describe_operations` lists them and the notation's layout modes; `layout_model` lays " +
      `out the diagram); ${joinWords(TEXT_LANE.map(modelWord), "or")} with \`edit_text\`, one exact replacement ` +
      "whose find you copy from `get_outline` (view element, or view section for Markdown).",
    "After a dry run (`dryRun`) of `edit_model` or `layout_model` the user says no to, call `withdraw_dry_run`: " +
      "until then an editor outside this chat that supports it shows you on the model and, in a BPMN process, marks " +
      "the elements it would change.",
    decisions,
    ...(others.length > 0 ? [`${others.join("; ")}.`] : []),
    "Pass the `baseVersion` from `get_outline` when a repeated edit must not apply twice, and run `validate` " +
      "after a change.",
  ].join(" ");
}

/**
 * the instructions for a server whose edit_model changes `edit` (the registry's EDIT_NOTATIONS, or a test's);
 * `modelers`: it keeps the modelers' records and has modeler_state (the mcpb kind)
 */
export function instructionsFor(edit: readonly string[], { modelers = false }: { modelers?: boolean } = {}): string {
  return [...INTRO, changeParagraph(edit), ...outro(modelers)].join("\n\n");
}

const INTRO = [
  `${SERVER_TITLE} works on a designIQ content repository on this computer: a folder with a designiq.yml whose ` +
    "models folder holds one model per file (BPMN processes, DMN decisions, Wardley Maps, Team Topologies, Event " +
    "Storming boards, Context Maps, Value Chains, Markdown documents and boards).",
  "The folder: the server finds it itself (the project folder, the client's roots, the working directory, and in " +
    "the desktop extension the only recent designIQ folder). Every tool that works on the repository takes `root`, " +
    "the absolute path of the folder this conversation works in; pass it when you know it. Every result names the " +
    "folder it acted on; when it says the server chose the only recent designIQ folder, tell the user which folder " +
    "that is. When no folder is found " +
    "or several are, ask the user which one and call `use_folder` with its path (absolute, or starting with ~/ for " +
    "the home folder). When the answer lists places to choose from (a folder to set up, a recent designIQ folder, " +
    "the designIQ workspace in the home folder), ask the user which one, then call `use_folder`, or " +
    "`init_content_repo` with confirmed: true, as the answer says; never pick the workspace without asking. " +
    "`whereami` shows what the server sees. `init_content_repo` creates a " +
    "designiq.yml: ask the user in the chat first and pass confirmed: true once they said yes; where the client " +
    "shows confirmation forms, designIQ asks there too and the user's answer there decides.",
  "To read a model: `list_models` lists them (at most 200 by path, then where the rest lies: continue with " +
    "`after`, or narrow with `notation` or `folder`); `get_outline` shows one as a compact outline within a budget, " +
    "with views for one element, its neighbours, a container, a search, a range of DMN rules or one Markdown " +
    "section; `validate` checks one model or all of them. `create_model` makes a new model of any notation.",
  "To bring in a model file from elsewhere on this computer (a download, an export of another tool, a file the " +
    "user attached to the chat): never read an attached model file or paste its text into a tool. Ask the user " +
    "for the file's path instead (on a Mac in Finder: right-click the file, hold Option and choose \"Copy … as " +
    'Pathname"; on Windows in Explorer: hold Shift, right-click the file and choose "Copy as path"), then call ' +
    "`import_model` with that path as its source. It copies the file into the models folder under a free name " +
    "(a .xml from a BPMN or DMN tool needs a `path` ending in .bpmn or .dmn) and answers the outline, never the " +
    "file's text. For a whole folder of models, call `use_folder` with it instead.",
];

/**
 * How a model is shown, what the open result names and the rule on Claude's own file tools; with `modelers` (the mcpb
 * kind) the open's answer names the modeler's id, and a paragraph says when to ask modeler_state what it shows.
 */
function outro(modelers: boolean): string[] {
  return [
    `To show a model to the user, open it in its modeler: ${OPEN_TOOLS}. The modeler loads and saves the file ` +
      "itself and you get one line back, which says whether a modeler can show here" +
      `${modelers ? " and, when designIQ could record it, names the modeler's id" : ""}; if the user sees none, say so.`,
    ...(modelers ? [MODELERS] : []),
    "Model files never pass through this conversation whole. Never use your own Read, Edit, Write, Grep or Bash, " +
      "or any other file tool, on a model file or on a decision's .tests.yaml in the models folder: use the designIQ " +
      "tools above. The one exception is a Markdown document, which your own Edit may change.",
  ];
}

/** the mcpb kind's paragraph on the modeler id and modeler_state; argument names stay out of backticks */
const MODELERS =
  'An open result names its modeler on a line "Modeler id: mdl-…" when designIQ could record it. The user can open ' +
  "other models, of any notation, in a modeler after you opened one, and after a chat reload a modeler shows the " +
  "model it showed last, so an open result in this conversation may name another model than the modeler shows. " +
  "Before you read, " +
  'change or discuss the model the user has open ("this model", "the model in the modeler"), call `modeler_state` ' +
  "with the ids from this conversation's open results and work on the model it says the modeler shows. When the " +
  "open result of the model the user has open names no modeler id, work on the path and folder that result names. " +
  "Call it without ids only when this conversation opened no model: it then lists the modelers whose model changed " +
  "most recently on this computer, from any conversation, so when more than one could be meant, ask the user " +
  "which, unless the user named the model. Never take another conversation's modeler for one this conversation " +
  "opened.";

/** the instructions of the plugin kind, which shows no modeler: edit_model changes the registry's EDIT_NOTATIONS */
export const INSTRUCTIONS = instructionsFor(EDIT_NOTATIONS);

/** the instructions of the mcpb kind, which keeps the modelers' records and has modeler_state */
export const INSTRUCTIONS_WITH_MODELERS = instructionsFor(EDIT_NOTATIONS, { modelers: true });
