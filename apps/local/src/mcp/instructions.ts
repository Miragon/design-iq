/**
 * The server instructions designIQ local sends at initialize: what it is, which tool
 * for which task, and the sentence that keeps Claude's own file tools off model
 * files, which carries the hard rule where no guard hook runs (ADR 0010 decision 2,
 * layer 2). One text for both kinds: it names no app-only tool, and the open_* tools
 * exist in both (their result says whether a modeler can show).
 *
 * It names the whole phase-1 tool set, including the tools the next step registers
 * (get_outline, edit_text, edit_model, describe_operations, layout_model,
 * simulate_decision, analyze_decision, run_decision_tests); test/server.test.ts
 * pins every name in it against tools/list, with those listed as pending.
 */
import { MCP_APP_WIDGETS } from "@designiq/mcp-kit/widgets";
import { byId } from "@designiq/notations";

const OPEN_TOOLS = MCP_APP_WIDGETS.map((w) => `\`${w.tool}\` (${byId(w.notation)?.label ?? w.notation})`).join(", ");

export const INSTRUCTIONS = [
  "designIQ local works on a designIQ content repository on this computer: a folder with a designiq.yml whose " +
    "models folder holds one model per file (BPMN processes, DMN decisions, Wardley Maps, Team Topologies, Event " +
    "Storming boards, Context Maps, Value Chains, Markdown documents and boards).",
  "The folder: the server finds it itself (the project folder, the client's roots, the working directory). Every " +
    "tool that works on the repository takes `root`, the absolute path of the folder this conversation works in; " +
    "pass it when you know it. When no folder is found or several are, ask the user which one and call " +
    "`use_folder` with its absolute path. `whereami` shows what the server sees. `init_content_repo` creates a " +
    "designiq.yml, and only once the user agreed.",
  "The models: `list_models` lists them, `get_outline` shows one as a compact outline (with views for one " +
    "element, a search, DMN rules or one Markdown section), `validate` checks one or all, `create_model` makes a " +
    "new one. `edit_model` changes a BPMN process by operations on its element ids (`describe_operations` lists " +
    "them, `layout_model` tidies the diagram); `edit_text` replaces one exact text in a Wardley Map, an Event " +
    "Storming board or a Markdown document. DMN decisions are read, simulated and tested with " +
    "`simulate_decision`, `analyze_decision` and `run_decision_tests`; people edit them in the modeler.",
  `To show a model to the user, open it in its modeler: ${OPEN_TOOLS}. The modeler loads and saves the file ` +
    "itself and you get one line back, which says whether a modeler can show here; if the user sees none, say so.",
  "Model files never pass through this conversation whole. Never use your own Read, Edit, Write, Grep or Bash, " +
    "or any other file tool, on a model file or on a decision's .tests.yaml in the models folder: use the designIQ " +
    "tools above. The one exception is a Markdown document, which your own Edit may change.",
].join("\n\n");
