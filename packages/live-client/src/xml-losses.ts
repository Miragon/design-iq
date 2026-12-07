/**
 * What a modeler's export of an XML model would leave out of the text it
 * imported (review H17), and the words the canvas says it with. xmlLosses
 * itself is @designiq/notations' (text only, no DOM, so an editing engine
 * without a canvas checks its write the same way); it is re-exported here for
 * the XML adapters (bpmn-sync, dmn-sync) and the MCP widget's bpmn and dmn
 * engines.
 */
export { xmlLosses } from "@designiq/notations/xml-losses";

/** at most this many of the losses a lossy text has are named: a message, not an inventory */
const NAMED_LOSSES = 5;

/** the text holds what the canvas cannot show (xmlLosses): what saving from it would drop */
export function lossyMessage(lost: readonly string[]): string {
  const named = lost.slice(0, NAMED_LOSSES).join(", ");
  const more = lost.length > NAMED_LOSSES ? ` and ${lost.length - NAMED_LOSSES} more` : "";
  return (
    `The diagram cannot show all of this model, and saving from it would drop ${named}${more}. ` +
    "Edits on the diagram are not saved until the source is fixed."
  );
}
