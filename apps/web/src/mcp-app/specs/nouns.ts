/**
 * What a designIQ modeler calls the model each engine shows: "Loading
 * <noun>…", New <noun>…, the cards. bpmn keeps "model" (the BPMN widget's
 * strings since its start), dmn says "decision", a Miragon notation its
 * descriptor's singular noun. One table the specs read their noun from, and
 * designIQ local's one widget reads before the incoming model's spec is
 * evaluated. Pure data: never the renderer registry
 * (notations/miragon/index.ts), whose lazy renderers a single-file build
 * inlines, so each Live Host widget would carry all five. DOM-free and
 * Node-loadable.
 */
import { MODELER_NOTATIONS } from "@designiq/mcp-kit/widgets";
import { byId } from "@designiq/notations";

const nounOf = (id: string): string => {
  const notation = byId(id);
  if (!notation) throw new Error(`widget: no notation descriptor for '${id}'`);
  return notation.noun.singular;
};

/** notation id → the noun a modeler of it shows */
export const WIDGET_NOUN: Readonly<Record<string, string>> = Object.fromEntries(
  MODELER_NOTATIONS.map((id) => [id, id === "bpmn" ? "model" : id === "dmn" ? "decision" : nounOf(id)]),
);
