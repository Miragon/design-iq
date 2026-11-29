/**
 * What a modeler's export of an XML model would leave out of the text it
 * imported (review H17): the exportLosses check of the XML adapters
 * (bpmn-sync, dmn-sync). bpmn-js and dmn-js import what they can read and
 * export what they hold: a second element with an id already taken, an
 * element in a place the schema has none for, or a shape the canvas cannot
 * draw (a BPMNShape without bounds, an edge whose ends are not drawn) is not
 * in what they export, and the next canvas edit would write the text back
 * without it.
 *
 * Read as text, without a DOM, so the prefix an export writes and the order
 * it writes in do not matter, and nothing in a comment, a CDATA section or a
 * processing instruction counts (an export drops comments, which hold no
 * model). Three counts are compared:
 *
 *  - every id on an element of the model, how often it stands there
 *  - every element without an id, by its local name
 *  - every element the diagram draws: the ids its shapes and edges
 *    (BPMNShape, BPMNEdge, DMNShape, DMNEdge) name. A shape or edge counts
 *    for what it draws, not for itself: a second one for an element already
 *    drawn, or one that names no element of the text, draws nothing, and its
 *    drop loses nothing the diagram shows
 *
 * What the modelers drop without a loss passes: a reference element
 * (incoming, outgoing, every *Ref and *Refs) that names an id the text does
 * not hold pointed at nothing.
 */

/** the shapes and edges of BPMNDI and DMNDI, by local name */
const DIAGRAM_ELEMENTS = new Set(["BPMNShape", "BPMNEdge", "DMNShape", "DMNEdge"]);
/** what a shape or edge names the element it draws by */
const DRAWS = /(?:^|\s)(?:bpmnElement|dmnElementRef)\s*=\s*(?:"([^"]*)"|'([^']*)')/;
const ID_ATTRIBUTE = /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)')/;
/** a start tag: its name, its attributes (quoted values may hold `>`), whether it closes itself */
const START_TAG = /<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
/** an element whose text names another element by its id */
const isReference = (local: string): boolean => local === "incoming" || local === "outgoing" || /Refs?$/.test(local);

/** the XML entities an attribute value or a text may spell an id with */
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (value: string): string =>
  value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name: string) => {
    if (/^#x/i.test(name)) return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    if (name.startsWith("#")) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
const attribute = (attributes: string, pattern: RegExp): string | undefined => {
  const match = pattern.exec(attributes);
  return match ? decode(match[1] ?? match[2] ?? "") : undefined;
};
/** a reference without the namespace prefix a QName may carry */
const unprefixed = (ref: string): string => ref.slice(ref.indexOf(":") + 1);

interface Element {
  name: string;
  local: string;
  id?: string;
  /** what a shape or edge draws */
  draws?: string;
  /** the text up to its first child or its end */
  text: string;
  /** inside a shape or edge (its bounds, waypoints, label) */
  inDiagram: boolean;
}

/** every element of `xml` in document order */
function elements(xml: string): Element[] {
  const out: Element[] = [];
  const open: Array<{ element: Element; children: boolean }> = [];
  const skipTo = (from: number, end: string): number => {
    const at = xml.indexOf(end, from);
    return at < 0 ? xml.length : at + end.length;
  };
  let at = 0;
  while (at < xml.length) {
    const lt = xml.indexOf("<", at);
    const top = open.at(-1);
    if (top && !top.children) top.element.text += xml.slice(at, lt < 0 ? xml.length : lt);
    if (lt < 0) break;
    if (xml.startsWith("<!--", lt)) at = skipTo(lt + 4, "-->");
    else if (xml.startsWith("<![CDATA[", lt)) {
      at = skipTo(lt + 9, "]]>");
      if (top && !top.children) top.element.text += xml.slice(lt + 9, at - 3);
    } else if (xml.startsWith("<?", lt)) at = skipTo(lt + 2, "?>");
    else if (xml.startsWith("</", lt)) {
      at = skipTo(lt + 2, ">");
      open.pop();
    } else if (xml.startsWith("<!", lt)) at = skipTo(lt + 2, ">");
    else {
      START_TAG.lastIndex = lt;
      const tag = START_TAG.exec(xml);
      if (!tag) {
        at = lt + 1;
        continue;
      }
      at = START_TAG.lastIndex;
      const name = tag[1]!;
      const attributes = tag[2] ?? "";
      const local = name.slice(name.indexOf(":") + 1);
      const parent = open.at(-1);
      if (parent) parent.children = true;
      const diagram = DIAGRAM_ELEMENTS.has(local);
      const element: Element = {
        name,
        local,
        text: "",
        inDiagram: parent !== undefined && (parent.element.inDiagram || DIAGRAM_ELEMENTS.has(parent.element.local)),
      };
      const id = attribute(attributes, ID_ATTRIBUTE);
      if (id !== undefined) element.id = id;
      const draws = diagram ? attribute(attributes, DRAWS) : undefined;
      if (draws !== undefined) element.draws = unprefixed(draws);
      out.push(element);
      if (tag[3] !== "/") open.push({ element, children: false });
    }
  }
  return out;
}

interface Inventory {
  /** how often each id stands on an element of the model */
  ids: Map<string, number>;
  /** local name → how many elements without an id, and the name first seen */
  unnamed: Map<string, { count: number; name: string }>;
  /** the ids of the model's elements the diagram draws, each with what draws it (a shape or an edge) */
  drawn: Map<string, string>;
}

function inventory(xml: string): Inventory {
  const all = elements(xml);
  const model = all.filter((e) => !e.inDiagram && !DIAGRAM_ELEMENTS.has(e.local));
  const ids = new Map<string, number>();
  for (const e of model) if (e.id !== undefined) ids.set(e.id, (ids.get(e.id) ?? 0) + 1);
  const unnamed = new Map<string, { count: number; name: string }>();
  for (const e of model) {
    if (e.id !== undefined) continue;
    // a reference to an id the text does not hold points at nothing
    if (isReference(e.local) && !ids.has(unprefixed(decode(e.text.trim())))) continue;
    const seen = unnamed.get(e.local);
    unnamed.set(e.local, { count: (seen?.count ?? 0) + 1, name: seen?.name ?? e.name });
  }
  const drawn = new Map<string, string>();
  for (const e of all) {
    if (e.draws !== undefined && ids.has(e.draws)) drawn.set(e.draws, e.local.endsWith("Edge") ? "edge" : "shape");
  }
  return { ids, unnamed, drawn };
}

/**
 * What `exported` holds less of than `text`: each id of the model it holds
 * fewer times (`'Task_1'`, a duplicate's second element included), each
 * element without an id it holds fewer of (`a bpmn:categoryValue`), and each
 * element of the text it no longer draws (`the shape of 'Task_1'`). Empty
 * when the export keeps everything of the text; what it adds or reorders is
 * no loss.
 */
export function xmlLosses(text: string, exported: string): string[] {
  const before = inventory(text);
  const after = inventory(exported);
  const lost: string[] = [];
  for (const [id, count] of before.ids) if ((after.ids.get(id) ?? 0) < count) lost.push(`'${id}'`);
  for (const [local, { count, name }] of before.unnamed) {
    if ((after.unnamed.get(local)?.count ?? 0) < count) lost.push(`a ${name}`);
  }
  for (const [id, kind] of before.drawn) if (!after.drawn.has(id)) lost.push(`the ${kind} of '${id}'`);
  return lost;
}
