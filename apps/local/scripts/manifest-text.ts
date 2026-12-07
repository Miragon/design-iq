/**
 * What Claude Desktop's extension page says about designIQ local (the .mcpb
 * manifest's long_description and keywords), for its users: what it does, where
 * the models live, no network, the hard rule in plain words, where the modelers
 * show (docs/designiq-local.md says the same at more length). Which models Claude
 * edits comes from the engine registry and the text lane (src/domain/edit-lanes.ts),
 * so an engine that lands is named here without an edit;
 * test/edit-notations.test.ts holds it to them. A module of its own, so the test
 * reads it without running the build (build-mcpb.ts).
 */
import { EDIT_NOTATIONS, joinWords, modelsWord } from "../src/domain/edit-lanes.ts";
import { TEXT_LANE } from "../src/domain/text-edit/types.ts";

/** the models Claude changes: edit_model's and edit_text's */
const EDITED = joinWords([...EDIT_NOTATIONS, ...TEXT_LANE].map(modelsWord));

export const LONG_DESCRIPTION = [
  "designIQ local lets Claude work with the models on your computer: BPMN processes, DMN decisions, Wardley " +
    "Maps, Team Topologies, Event Storming boards, Context Maps, Value Chains and Markdown documents. Claude " +
    `lists, explains and validates them, and edits ${EDITED}. Every notation but Markdown opens in a designIQ ` +
    "modeler, where you edit the model yourself.",
  "Your models are files in a folder with a designiq.yml. designIQ local uses the folder of your session, a " +
    "recent designIQ folder or a folder you name. When there is none, Claude offers to set up your designIQ " +
    "workspace, ~/designIQ in your home folder (%USERPROFILE%\\designIQ on Windows), and does so once you say " +
    "yes. Nothing is asked at install time.",
  "designIQ local makes no network calls and needs no account, login or git. It never hands Claude a model " +
    "file's whole text: Claude sees an outline (names, steps, connections), and when it asks, one section of a " +
    "document or the lines of one element of a Wardley Map or Event Storming board. It changes a model through " +
    "edits designIQ applies, while a modeler loads and saves the file itself.",
  "The modelers show in Claude Desktop's Code tab, in the classic chat and in an incognito chat; in a new chat " +
    "perhaps only after your next message. Reports say they do not show in some unified Chat or Cowork sessions, " +
    "where the tools still work. On Windows designIQ local is a preview: designIQ's CI runs the tools' tests on " +
    "Windows, and the modelers there are not checked yet. Ask Claude to call whereami to see what designIQ local " +
    "sees.",
].join("\n\n");

/** the manifest's keywords: one per notation, the board and Markdown included */
export const KEYWORDS = [
  "designiq",
  "modeling",
  "process-modeling",
  "local",
  "bpmn",
  "dmn",
  "wardley-maps",
  "team-topologies",
  "event-storming",
  "context-maps",
  "value-chains",
  "boards",
  "markdown",
  "mcp-apps",
];
