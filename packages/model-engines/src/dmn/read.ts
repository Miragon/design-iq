/**
 * A DMN text in and out, with the moddle dmn-js reads and writes it with
 * (dmn-moddle, pinned with dmn-js-shared's): fromXML as the decision modeler
 * opens a file, and toXML with `format`, which is what its save writes, so the
 * engine's text is the modeler's canonical form (a hand-formatted file is
 * normalized by the first write, with a note).
 *
 * dmn-moddle reads leniently: what it cannot read becomes a warning and is left
 * out of the model, and so out of every write. So a text is taken only when a
 * write keeps all of it (docs/local-designiq-phase-2.md, 4.5):
 *
 * - a syntax error (an attribute without quotes, a text that ends inside a tag,
 *   no XML at all) is `parse`, without the parser's message: it quotes the file
 *   (the hard rule of ADR 0010);
 * - a DMN 1.1 or 1.2 file, which dmn-moddle does not read (dmn-js migrates it
 *   on import), is `unsupported`;
 * - an element the schema has no place for, a second element of an id, an id
 *   that is no XML id: dmn-moddle leaves them out, and xmlLosses counts what
 *   the canonical write lacks of the text. Either is `lossy`, as a count, never
 *   the ids xmlLosses quotes;
 * - XML comments, a text where the schema holds none and a reference to an
 *   element the file does not have (a shape's dmnElementRef, say) are dropped
 *   by every save of the modeler too: notes with a count.
 *
 * What the engine writes is read back before it is answered: a text dmn-moddle
 * reads with a warning is the engine's bug (`unexpected-change`), never saved.
 */
import { xmlLosses } from "@designiq/notations/xml-losses";
import { EngineRefusal } from "@miragon/modeler-operations";
import { DmnModdle } from "dmn-moddle";

import type {
  DecisionRuleElement,
  DecisionTableElement,
  FeelTextElement,
  InputClauseElement,
  OutputClauseElement,
} from "./cells.ts";

/** a moddle element: its type, and its properties as dmn-moddle names them */
export interface ModdleElement {
  readonly $type: string;
  id?: string;
  name?: string;
}

/** dmn:InformationItem: a decision's or an input data's variable */
export interface VariableElement extends ModdleElement {
  typeRef?: string;
}

/** dmn:LiteralExpression and dmn:UnaryTests: a FEEL text */
export interface FeelElement extends ModdleElement, FeelTextElement {
  typeRef?: string;
}

export interface InputClause extends ModdleElement, InputClauseElement {
  inputExpression?: FeelElement;
  inputValues?: FeelElement;
}

export interface OutputClause extends ModdleElement, OutputClauseElement {
  outputValues?: FeelElement;
}

export interface DecisionRule extends ModdleElement, DecisionRuleElement {
  /** the rule's annotation, as the outline shows it */
  description?: string;
  inputEntry?: FeelElement[];
  outputEntry?: FeelElement[];
}

export interface DecisionTable extends ModdleElement, DecisionTableElement {
  input?: InputClause[];
  output?: OutputClause[];
  rule?: DecisionRule[];
}

/** dmn:DMNElementReference: an href (`#id`) */
export interface HrefElement extends ModdleElement {
  href?: string;
}

/**
 * dmn:InformationRequirement, dmn:KnowledgeRequirement and
 * dmn:AuthorityRequirement: what an element requires, by href (`#id`)
 */
export interface RequirementElement extends ModdleElement {
  requiredDecision?: HrefElement;
  requiredInput?: HrefElement;
  requiredKnowledge?: HrefElement;
  requiredAuthority?: HrefElement;
}

export interface DecisionElement extends ModdleElement {
  variable?: VariableElement;
  informationRequirement?: RequirementElement[];
  knowledgeRequirement?: RequirementElement[];
  authorityRequirement?: RequirementElement[];
  decisionLogic?: DecisionTable | FeelElement;
}

export interface InputDataElement extends ModdleElement {
  variable?: VariableElement;
}

/** dmn:KnowledgeSource: its authority requirements and its type, a free text */
export interface KnowledgeSourceElement extends ModdleElement {
  authorityRequirement?: RequirementElement[];
  type?: string;
}

/** dmn:DecisionService: the decisions and input data it names, by href */
export interface DecisionServiceElement extends ModdleElement {
  outputDecision?: HrefElement[];
  encapsulatedDecision?: HrefElement[];
  inputDecision?: HrefElement[];
  inputData?: HrefElement[];
}

/** dmn:Association: a line between a text annotation and an element, by href */
export interface AssociationElement extends ModdleElement {
  sourceRef?: HrefElement;
  targetRef?: HrefElement;
}

/** dc:Bounds */
export interface BoundsElement extends ModdleElement {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** dc:Point */
export interface PointElement extends ModdleElement {
  x: number;
  y: number;
}

/** dmndi:DMNShape and dmndi:DMNEdge: what they draw is the element dmnElementRef names */
export interface DiagramElement extends ModdleElement {
  dmnElementRef?: ModdleElement;
  bounds?: BoundsElement;
  waypoint?: PointElement[];
}

/** dmndi:DMNDiagram */
export interface DmnDiagramElement extends ModdleElement {
  diagramElements?: DiagramElement[];
}

/** dmndi:DMNDI */
export interface DmnDiElement extends ModdleElement {
  diagrams?: DmnDiagramElement[];
}

export interface DefinitionsElement extends ModdleElement {
  drgElement?: ModdleElement[];
  artifact?: ModdleElement[];
  dmnDI?: DmnDiElement;
}

/** the part of dmn-moddle the engine uses */
export interface Moddle {
  fromXML(
    xml: string,
    type: string,
  ): Promise<{
    rootElement?: DefinitionsElement;
    elementsById: Record<string, unknown>;
    warnings: { message?: string; error?: { message?: string } }[];
  }>;
  toXML(element: object, options: { format: boolean }): Promise<{ xml: string }>;
  create<T extends ModdleElement>(type: string, properties: Omit<T, "$type">): T;
}

/** one moddle, as dmn-js builds it: no extension packages, so a camunda attribute stays an attribute it keeps */
let shared: Moddle | undefined;
export const moddle = (): Moddle => (shared ??= DmnModdle() as unknown as Moddle);

/** a read file: its model, every id it holds, its canonical text and what the write drops in words */
export interface DmnRead {
  readonly root: DefinitionsElement;
  /** every id of the file, the diagram's included: new ids never take one */
  readonly ids: Set<string>;
  /** the text dmn-moddle writes of it */
  readonly canonical: string;
  /** what a write of this file drops that the decision modeler drops too, counted */
  readonly notes: string[];
}

/**
 * The errors moddle-xml raises for an element it reads and cannot place: the
 * element is left out, the text around it is read. Every other error is the
 * XML parser's (saxen): the text is no XML dmn-moddle reads.
 */
const LEFT_OUT =
  /^(?:unknown type|unrecognized element|unexpected element|duplicate ID|illegal ID|expected element|expected no sub nodes) /;
/** a text in an element that holds none: dropped by every save of the modeler */
const BODY_TEXT = /^unexpected body text /;
/** a reference attribute that names no element of the file: moddle leaves it out, every save of the modeler drops it */
const UNRESOLVED = /^unresolved reference /;

/** the namespaces of DMN before 1.3, which dmn-js migrates on import and dmn-moddle does not read */
const OLDER_DMN =
  /["'](?:http:\/\/www\.omg\.org\/spec\/DMN\/20151101\/dmn\.xsd|https?:\/\/www\.omg\.org\/spec\/DMN\/20180521\/MODEL\/?)["']/;

const parseRefusal = (): EngineRefusal =>
  new EngineRefusal(
    "parse",
    "the file does not read as DMN (validate names the problem); nothing was changed",
    "model",
  );

/** "1 XML comment", "2 XML comments" */
const counted = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** how many XML comments a text holds, outside CDATA sections; linear */
export function commentCount(text: string): number {
  let n = 0;
  let at = 0;
  for (;;) {
    const comment = text.indexOf("<!--", at);
    if (comment === -1) return n;
    const cdata = text.indexOf("<![CDATA[", at);
    if (cdata !== -1 && cdata < comment) {
      const end = text.indexOf("]]>", cdata + 9);
      if (end === -1) return n;
      at = end + 3;
      continue;
    }
    n++;
    const end = text.indexOf("-->", comment + 4);
    if (end === -1) return n;
    at = end + 3;
  }
}

/** the text dmn-moddle writes of a model: what the decision modeler's save writes */
export async function writeDmn(root: DefinitionsElement): Promise<string> {
  return (await moddle().toXML(root, { format: true })).xml;
}

/** a DMN text read for an edit, or the refusal that says why the engine does not write it (see the header) */
export async function readDmn(text: string): Promise<DmnRead> {
  let read: Awaited<ReturnType<Moddle["fromXML"]>>;
  try {
    read = await moddle().fromXML(text, "dmn:Definitions");
  } catch {
    if (OLDER_DMN.test(text)) {
      throw new EngineRefusal(
        "unsupported",
        "the file is DMN 1.1 or 1.2; this engine edits DMN 1.3, which the decision modeler writes when it saves " +
          "the file once; nothing was changed",
        "model",
      );
    }
    throw parseRefusal();
  }
  const root = read.rootElement;
  if (root === undefined) throw parseRefusal();
  let leftOut = 0;
  let bodyTexts = 0;
  let unresolved = 0;
  for (const warning of read.warnings) {
    // a warning without an error: a reference to nothing, which the write drops (a note), an attribute moddle
    // keeps or an encoding it reads as UTF-8 (no loss)
    const message = warning.error?.message;
    if (message === undefined) {
      if (UNRESOLVED.test(warning.message ?? "")) unresolved++;
      continue;
    }
    if (BODY_TEXT.test(message)) bodyTexts++;
    else if (LEFT_OUT.test(message)) leftOut++;
    else throw parseRefusal();
  }
  const canonical = await writeDmn(root);
  // a text in canonical form is its own write: nothing to lose, nothing to count
  const lost = canonical === text ? 0 : xmlLosses(text, canonical).length;
  if (lost > 0 || leftOut > 0) {
    const parts = counted(Math.max(lost, leftOut), "part");
    throw new EngineRefusal(
      "lossy",
      `the file holds ${parts} the decision modeler does not keep (validate names them), so a write would lose ` +
        "them; nothing was changed",
      "model",
    );
  }
  const notes: string[] = [];
  const comments = canonical === text ? 0 : commentCount(text);
  if (comments > 0) {
    notes.push(`the write drops ${counted(comments, "XML comment")}, which the decision modeler keeps none of`);
  }
  if (unresolved > 0) {
    notes.push(
      `the write drops ${counted(unresolved, "reference")} to an element the file does not have, as every save of ` +
        "the decision modeler does",
    );
  }
  if (bodyTexts > 0) {
    notes.push(
      `the write drops ${counted(bodyTexts, "text")} standing where the DMN schema holds none (validate names ` +
        "them), as every save of the decision modeler does",
    );
  }
  return { root, ids: new Set(Object.keys(read.elementsById)), canonical, notes };
}

/**
 * The text the engine wrote, read back as the decision modeler reads it: a
 * warning (an id it made twice, an element where the schema has none, a
 * reference to an element the text does not have) is the engine's bug, refused
 * whatever lint says, never saved for the modeler to drop. The engine writes
 * no reference to nothing: dmn-moddle leaves the input's out (a note of
 * readDmn), so the text it writes has none of its own.
 */
export async function readBack(text: string): Promise<void> {
  let ok: boolean;
  try {
    const read = await moddle().fromXML(text, "dmn:Definitions");
    ok =
      read.rootElement !== undefined &&
      read.warnings.every((w) => w.error === undefined && !UNRESOLVED.test(w.message ?? ""));
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new EngineRefusal(
      "unexpected-change",
      "the engine wrote a DMN text the decision modeler would not read whole; nothing was written",
      "internal",
    );
  }
}
