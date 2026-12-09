/**
 * What Claude Desktop's extension page says about designIQ local (the .mcpb
 * manifest's long_description and keywords), for its users, under the name they see
 * (SERVER_TITLE, the manifest's display_name): what it does, where the models live,
 * no network, the hard rule in plain words, where the modelers show
 * (docs/designiq-local.md says the same at more length). Which models there
 * are comes from the notation registry, which open in a modeler from the widget
 * registry, and which Claude edits from the engine registry and the text lane
 * (src/domain/edit-lanes.ts), so a notation, a modeler or an engine that lands is
 * named here without an edit;
 * test/edit-notations.test.ts holds it to them. A module of its own, so the test
 * reads it without running the build (build-mcpb.ts).
 */
import { NOTATIONS } from "@designiq/notations";

import { EDIT_NOTATIONS, joinWords, modelerTool, modelsWord } from "../src/domain/edit-lanes.ts";
import { SERVER_TITLE } from "../src/domain/names.ts";
import { TEXT_LANE } from "../src/domain/text-edit/types.ts";

/** what the long description says after which models Claude edits */
const REST = [
  `Your models are files in a folder with a designiq.yml. ${SERVER_TITLE} uses the folder of your session, a ` +
    "recent designIQ folder or a folder you name. When there is none, Claude offers to set up your designIQ " +
    "workspace, ~/designIQ in your home folder (%USERPROFILE%\\designIQ on Windows), and does so once you say " +
    "yes. Nothing is asked at install time.",
  `${SERVER_TITLE} makes no network calls and needs no account, login or git. It never hands Claude a model ` +
    "file's whole text: Claude sees an outline (names, steps, connections), and when it asks, one section of a " +
    "document or the lines of one element of a Wardley Map or Event Storming board. It changes a model through " +
    "edits designIQ applies, while a modeler loads and saves the file itself.",
  "The modelers show in Claude Desktop's Code tab, in the classic chat and in an incognito chat; in a new chat " +
    "perhaps only after your next message. Reports say they do not show in some unified Chat or Cowork sessions, " +
    `where the tools still work. On Windows ${SERVER_TITLE} is a preview: designIQ's CI runs the tools' tests on ` +
    `Windows, and the modelers there are not checked yet. Ask Claude to call whereami to see what ${SERVER_TITLE} ` +
    "sees.",
];

/** every registered notation's models, and those no designIQ modeler opens (Markdown documents and boards) */
const ALL = NOTATIONS.map((n) => n.id);
const UNOPENED = ALL.filter((id) => modelerTool(id) === undefined);

/** the long description for an edit_model that changes `edit` (the registry's EDIT_NOTATIONS, or a test's) */
export const longDescriptionFor = (edit: readonly string[]): string =>
  [
    `${SERVER_TITLE} lets Claude work with the models on your computer: ${joinWords(ALL.map(modelsWord))}. Claude ` +
      // the models Claude changes: edit_model's and edit_text's
      `lists, explains and validates them, and edits ${joinWords([...edit, ...TEXT_LANE].map(modelsWord))}. ` +
      `Every model but ${joinWords(UNOPENED.map(modelsWord))} opens in a designIQ modeler, where you edit the ` +
      "model yourself.",
    ...REST,
  ].join("\n\n");

export const LONG_DESCRIPTION = longDescriptionFor(EDIT_NOTATIONS);

/** the manifest's keywords: the maker and the platform, then one per notation, the board and Markdown included */
export const KEYWORDS = [
  "miragon",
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
