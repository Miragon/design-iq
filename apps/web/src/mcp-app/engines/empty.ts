/**
 * What counts as an empty model (WidgetEngine.isEmpty, designIQ local's
 * empty card): create_model's starter text (packages/notations/templates.ts)
 * is empty, any element the user added is not. Read STRUCTURALLY off what
 * bpmn-js and dmn-js hand out (the element registry, the definitions), so
 * node --test checks the rules without a canvas; the Miragon renderers ask
 * their element surface and judge the text they export (engines/miragon.ts),
 * since the surface lists addressable elements only.
 *
 * DOM-free (`.ts` relative imports): node --test loads it.
 */

/** an entry of bpmn-js's element registry, as far as the rule reads it */
export interface BpmnElementLike {
  type: string;
  /** absent on a root (the process, the collaboration) */
  parent?: unknown;
  /** set on an external label: its element's, never one of its own */
  labelTarget?: unknown;
  incoming?: readonly unknown[];
  outgoing?: readonly unknown[];
  businessObject?: { name?: string; eventDefinitions?: readonly unknown[] };
}

/**
 * BPMN: the starter's one unnamed none start event, without a flow, and
 * nothing else on the canvas. A canvas with nothing at all is not the
 * starter: the card's hint names the start event.
 */
export function bpmnIsEmpty(elements: readonly BpmnElementLike[]): boolean {
  const placed = elements.filter((e) => e.parent !== undefined && e.parent !== null && !e.labelTarget);
  if (placed.length !== 1) return false;
  const only = placed[0]!;
  const bo = only.businessObject ?? {};
  return (
    only.type === "bpmn:StartEvent" &&
    !bo.name?.trim() &&
    (bo.eventDefinitions?.length ?? 0) === 0 &&
    (only.incoming?.length ?? 0) === 0 &&
    (only.outgoing?.length ?? 0) === 0
  );
}

/** dmn-js's definitions, as far as the rule reads them */
export interface DmnDefinitionsLike {
  drgElement?: ReadonlyArray<{ $type: string; decisionLogic?: DmnLogicLike }>;
  artifact?: readonly unknown[];
}

interface DmnLogicLike {
  $type: string;
  input?: ReadonlyArray<{ label?: string; inputExpression?: { text?: string } }>;
  output?: ReadonlyArray<{ name?: string; label?: string }>;
  rule?: readonly unknown[];
}

const blank = (text: string | undefined): boolean => !text?.trim();

/**
 * DMN: the starter's one decision whose table has no rule and at most one
 * input and one output, neither named yet; no other element, no annotation.
 * The decision's own name does not count: the starter carries the title.
 */
export function dmnIsEmpty(definitions: DmnDefinitionsLike | undefined): boolean {
  const drg = definitions?.drgElement ?? [];
  if (drg.length !== 1 || (definitions?.artifact?.length ?? 0) > 0) return false;
  const decision = drg[0]!;
  const logic = decision.decisionLogic;
  if (decision.$type !== "dmn:Decision" || logic?.$type !== "dmn:DecisionTable") return false;
  const inputs = logic.input ?? [];
  const outputs = logic.output ?? [];
  return (
    (logic.rule?.length ?? 0) === 0 &&
    inputs.length <= 1 &&
    outputs.length <= 1 &&
    inputs.every((i) => blank(i.inputExpression?.text) && blank(i.label)) &&
    outputs.every((o) => blank(o.name) && blank(o.label))
  );
}

/**
 * The five Miragon notations, by the canonical text the renderer exports:
 * their element surfaces list addressable elements only and leave out what
 * the user placed beside them (Wardley's notes and attitudes, Event
 * Storming's notes and drawings), so the text decides. A DSL (Wardley, Event
 * Storming) is empty when every line is its `title`, a JSON document (Team
 * Topology, Context Map, Value Chain) when every list at its top is. Anything
 * else, a setting such as a map's size included, is not empty: the card never
 * calls a model empty that holds something.
 */
export function miragonTextIsEmpty(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    let doc: unknown;
    try {
      doc = JSON.parse(trimmed);
    } catch {
      return false;
    }
    if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return false;
    return Object.values(doc).every((value) => !Array.isArray(value) || value.length === 0);
  }
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return lines.length > 0 && lines.every((line) => /^title(\s|$)/.test(line));
}
