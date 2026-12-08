/**
 * What a modeler's export of an XML model would leave out of the text it
 * imported (review H17): the exportLosses check of the XML adapters
 * (live-client's bpmn-sync, dmn-sync) and of the MCP widget's bpmn and dmn
 * engines, and what an editing engine without a canvas checks its write
 * with. It lives here, imports nothing and reads no DOM, so every host runs
 * the same check; live-client re-exports it. bpmn-js
 * and dmn-js import what they can read and export what they hold: a second
 * element with an id already taken, an element in a place the schema has none
 * for, or a shape the canvas cannot draw (a BPMNShape without bounds, an edge
 * whose ends are not drawn) is not in what they export, and the next canvas
 * edit would write the text back without it.
 *
 * Read as text, without a DOM, so the prefix an export writes and the order
 * it writes in do not matter, and nothing in a comment, a CDATA section or a
 * processing instruction counts (an export drops comments, which hold no
 * model). Three counts are compared:
 *
 *  - every id on an element of the model, how often it stands there
 *  - every element without an id, by its local name or, with an `xsi:type`,
 *    the element that type stands for: moddle writes a substitute as its
 *    property with the type (`<formalExpression>` as
 *    `<expression xsi:type="tFormalExpression">`) and leaves the type off
 *    where the property's own type is meant (`<childLaneSet
 *    xsi:type="tLaneSet">` as `<childLaneSet>`), so either name matches
 *  - every element the diagram draws: the ids its shapes and edges
 *    (BPMNShape, BPMNEdge, DMNShape, DMNEdge) name. A shape or edge counts
 *    for what it draws, not for itself: a second one for an element already
 *    drawn, or one that names no element of the text, draws nothing, and its
 *    drop loses nothing the diagram shows
 *
 * What the modelers drop without a loss passes:
 *
 *  - a reference element (incoming, outgoing, every *Ref and *Refs) whose
 *    text names no id of the text, read exactly as moddle reads it (no trim,
 *    no prefix taken off): it pointed at nothing
 *  - the shapes and edges of a process no participant and no plane shows, of
 *    which the canvas draws nothing (elements outside the pools, as Signavio
 *    and Trisotech export them): bpmn-js never draws them, and every save of
 *    every bpmn-js modeler drops their DI. The validator warns about them
 *    (bpmn/di), the canvas stays editable (review of H17)
 */

/** the shapes and edges of BPMNDI and DMNDI, by local name */
const DIAGRAM_ELEMENTS = new Set(["BPMNShape", "BPMNEdge", "DMNShape", "DMNEdge"]);
/** what a shape or edge names the element it draws by */
const DRAWS = /(?:^|\s)(?:bpmnElement|dmnElementRef)\s*=\s*(?:"([^"]*)"|'([^']*)')/;
const ID_ATTRIBUTE = /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)')/;
/** the type an element names instead of its tag's (`xsi:type="bpmn:tFormalExpression"`) */
const XSI_TYPE = /(?:^|\s)xsi:type\s*=\s*(?:"([^"]*)"|'([^']*)')/;
/** what shows a process on the canvas: a participant's processRef, a plane's bpmnElement */
const PROCESS_REF = /(?:^|\s)processRef\s*=\s*(?:"([^"]*)"|'([^']*)')/;
/**
 * a start tag: its name, its attributes (quoted values may hold `>`), whether it closes itself.
 * No name holds `<`, `=` or a quote (no XML name does): a name that could run on over the next
 * `<` made every failed match rescan the rest of the text, quadratic in a crafted text.
 */
const START_TAG = /<([^\s/>!?<="']+)((?:\s+[^\s/>!?<="']+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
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
/** the element an XSD type stands for: `bpmn:tFormalExpression` → `formalExpression` */
const typeElement = (type: string): string => {
  const local = unprefixed(type).replace(/^t(?=[A-Z])/, "");
  return local.charAt(0).toLowerCase() + local.slice(1);
};

interface Element {
  name: string;
  local: string;
  /** the names it matches by without an id: its local name, and the element its xsi:type stands for */
  kinds: string[];
  id?: string;
  /** what a shape or edge draws */
  draws?: string;
  /** a participant's processRef, a plane's bpmnElement: the process it shows */
  shows?: string;
  /** the text up to its first child or its end, entities decoded */
  text: string;
  /** inside a shape or edge (its bounds, waypoints, label) */
  inDiagram: boolean;
  /** the model's element below the document element it stands in (a process, a collaboration) */
  root?: Element;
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
    if (top && !top.children) top.element.text += decode(xml.slice(at, lt < 0 ? xml.length : lt));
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
      const type = attribute(attributes, XSI_TYPE);
      const typed = type === undefined ? undefined : typeElement(type);
      const element: Element = {
        name,
        local,
        kinds: typed === undefined || typed === local ? [local] : [local, typed],
        text: "",
        inDiagram: parent !== undefined && (parent.element.inDiagram || DIAGRAM_ELEMENTS.has(parent.element.local)),
      };
      // the document element's children are the roots; theirs carry them on
      const root = open.length === 1 ? element : open.length > 1 ? parent?.element.root : undefined;
      if (root) element.root = root;
      const id = attribute(attributes, ID_ATTRIBUTE);
      if (id !== undefined) element.id = id;
      const draws = diagram ? attribute(attributes, DRAWS) : undefined;
      if (draws !== undefined) element.draws = unprefixed(draws);
      const shows =
        local === "participant"
          ? attribute(attributes, PROCESS_REF)
          : local === "BPMNPlane"
            ? attribute(attributes, DRAWS)
            : undefined;
      if (shows !== undefined) element.shows = shows;
      out.push(element);
      if (tag[3] !== "/") open.push({ element, children: false });
    }
  }
  return out;
}

interface Inventory {
  /** how often each id stands on an element of the model */
  ids: Map<string, number>;
  /** the elements without an id, but a reference to nothing */
  unnamed: Element[];
  /** the ids of the model's elements the diagram draws, each with what draws it (a shape or an edge) */
  drawn: Map<string, string>;
  /** id → the root of the model it stands in (its process, its collaboration) */
  rootOf: Map<string, Element>;
  /** the processes a participant or a plane shows */
  shown: Set<string>;
}

function inventory(xml: string): Inventory {
  const all = elements(xml);
  const model = all.filter((e) => !e.inDiagram && !DIAGRAM_ELEMENTS.has(e.local));
  const ids = new Map<string, number>();
  const rootOf = new Map<string, Element>();
  for (const e of model) {
    if (e.id === undefined) continue;
    ids.set(e.id, (ids.get(e.id) ?? 0) + 1);
    if (e.root && !rootOf.has(e.id)) rootOf.set(e.id, e.root);
  }
  // a reference to an id the text does not hold points at nothing: read as
  // moddle reads it, the text exactly as it stands
  const unnamed = model.filter((e) => e.id === undefined && !(isReference(e.local) && !ids.has(e.text)));
  const drawn = new Map<string, string>();
  for (const e of all) {
    if (e.draws !== undefined && ids.has(e.draws)) drawn.set(e.draws, e.local.endsWith("Edge") ? "edge" : "shape");
  }
  const shown = new Set<string>();
  for (const e of all) if (e.shows !== undefined) shown.add(e.shows);
  return { ids, unnamed, drawn, rootOf, shown };
}

/**
 * The elements without an id of `before` that no element of `after` matches
 * by a name (Element.kinds), one each: those of one name first, and each
 * matched by one of one name where it can, so an element two names match
 * stays for one only it can take.
 *
 * In linear time: each name's candidates are taken in their order, and a
 * candidate once used stays used, so a name's search goes on where it last
 * stopped. A text near the save gate's 8 MB holds tens of thousands of
 * elements without an id (a decision table's texts), which a search from
 * the first candidate on every time took minutes to pair.
 */
function unmatched(before: Element[], after: Element[]): Element[] {
  const byKind = new Map<string, Element[]>();
  for (const e of after) {
    for (const kind of e.kinds) {
      const candidates = byKind.get(kind);
      if (candidates) candidates.push(e);
      else byKind.set(kind, [e]);
    }
  }
  for (const candidates of byKind.values()) candidates.sort((a, b) => a.kinds.length - b.kinds.length);
  const used = new Set<Element>();
  /** per name, the index of its first candidate that may be unused: every one before it is used */
  const next = new Map<string, number>();
  const firstUnused = (kind: string): Element | undefined => {
    const candidates = byKind.get(kind);
    if (!candidates) return undefined;
    let at = next.get(kind) ?? 0;
    while (at < candidates.length && used.has(candidates[at]!)) at++;
    next.set(kind, at);
    return candidates[at];
  };
  const lost: Element[] = [];
  for (const e of [...before].sort((a, b) => a.kinds.length - b.kinds.length)) {
    let match: Element | undefined;
    for (const kind of e.kinds) {
      match = firstUnused(kind);
      if (match) break;
    }
    if (match) used.add(match);
    else lost.push(e);
  }
  return lost;
}

/**
 * What `exported` holds less of than `text`: each id of the model it holds
 * fewer times (`'Task_1'`, a duplicate's second element included), each
 * element without an id it holds fewer of (`a bpmn:categoryValue`), and each
 * element of the text it no longer draws (`the shape of 'Task_1'`), unless
 * the canvas draws nothing of the process it stands in, which nothing shows.
 * Empty when the export keeps everything of the text; what it adds or
 * reorders is no loss.
 */
export function xmlLosses(text: string, exported: string): string[] {
  const before = inventory(text);
  const after = inventory(exported);
  const lost: string[] = [];
  for (const [id, count] of before.ids) if ((after.ids.get(id) ?? 0) < count) lost.push(`'${id}'`);
  for (const name of new Set(unmatched(before.unnamed, after.unnamed).map((e) => e.name))) lost.push(`a ${name}`);
  /** the processes the export draws an element of */
  const drawnProcesses = new Set<Element>();
  for (const id of after.drawn.keys()) {
    const root = before.rootOf.get(id);
    if (root) drawnProcesses.add(root);
  }
  const neverDrawn = (id: string): boolean => {
    const root = before.rootOf.get(id);
    return (
      root !== undefined &&
      root.local === "process" &&
      !drawnProcesses.has(root) &&
      (root.id === undefined || !before.shown.has(root.id))
    );
  };
  for (const [id, kind] of before.drawn) {
    if (!after.drawn.has(id) && !neverDrawn(id)) lost.push(`the ${kind} of '${id}'`);
  }
  return lost;
}
