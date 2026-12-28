/** The elements of a topology as one: what its document keeps in four lists. */
import type { FlowShape, InteractionShape, TeamNode, TextAnnotation, TtDocument } from "./draft.ts";

export type TopologyElement =
  | { readonly kind: "team"; readonly shape: TeamNode }
  | { readonly kind: "interaction"; readonly shape: InteractionShape }
  | { readonly kind: "flow"; readonly shape: FlowShape }
  | { readonly kind: "annotation"; readonly shape: TextAnnotation };

export type ElementKind = TopologyElement["kind"];

/** the elements of a document: teams, interactions, flows, annotations, each in the file's order */
export class DocumentElements implements Iterable<TopologyElement> {
  readonly #doc: TtDocument;

  constructor(doc: TtDocument) {
    this.#doc = doc;
  }

  *[Symbol.iterator](): Iterator<TopologyElement> {
    for (const shape of this.#doc.nodes) yield { kind: "team", shape };
    for (const shape of this.#doc.interactions) yield { kind: "interaction", shape };
    for (const shape of this.#doc.flows) yield { kind: "flow", shape };
    for (const shape of this.#doc.annotations) yield { kind: "annotation", shape };
  }

  byId(): Map<string, TopologyElement> {
    const byId = new Map<string, TopologyElement>();
    for (const element of this) byId.set(element.shape.id, element);
    return byId;
  }
}
