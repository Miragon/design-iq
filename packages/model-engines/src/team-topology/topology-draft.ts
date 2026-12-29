/**
 * The topology a batch changes in place, as its ops add and drop elements. What an
 * op adds has the schema model's default size and no place yet: the placement pass
 * gives it one (place.ts).
 */
import {
  ANNOTATION_SPEC,
  FLOW_SPEC,
  INTERACTION_MODE_SPECS,
  type InteractionMode,
  TEAM_TYPE_SPECS,
  type TeamType,
} from "@miragon/team-topologies-schema-model";

import type { FlowShape, InteractionShape, TeamNode, TextAnnotation, TtDocument } from "./draft.ts";
import { DocumentElements, type TopologyElement } from "./elements.ts";

export class TopologyDraft {
  readonly #doc: TtDocument;
  readonly #elements: Map<string, TopologyElement>;
  readonly #fresh = new Set<string>();
  /** what the batch dropped and the document still lists: a list is walked once for many of them */
  readonly #dropped = new Set<object>();

  constructor(doc: TtDocument) {
    this.#doc = doc;
    this.#elements = new DocumentElements(doc).byId();
  }

  /** the document as the batch has it now */
  get doc(): TtDocument {
    const dropped = this.#dropped;
    if (dropped.size > 0) {
      const doc = this.#doc;
      doc.nodes = doc.nodes.filter((x) => !dropped.has(x));
      doc.interactions = doc.interactions.filter((x) => !dropped.has(x));
      doc.flows = doc.flows.filter((x) => !dropped.has(x));
      doc.annotations = doc.annotations.filter((x) => !dropped.has(x));
      dropped.clear();
    }
    return this.#doc;
  }

  get elements(): ReadonlyMap<string, TopologyElement> {
    return this.#elements;
  }

  /** undefined for an id the batch gave to an element of another kind */
  interaction(id: string): InteractionShape | undefined {
    const element = this.#elements.get(id);
    return element?.kind === "interaction" ? element.shape : undefined;
  }

  /** the ids of what the batch added and still holds */
  get fresh(): ReadonlySet<string> {
    return this.#fresh;
  }

  /** the annotations, in the document's order */
  annotations(): TextAnnotation[] {
    return this.#doc.annotations.filter((a) => this.holds(a));
  }

  /** whether an annotation is still one of the topology, not another one with its id */
  holds(annotation: TextAnnotation): boolean {
    return this.#elements.get(annotation.id)?.shape === annotation;
  }

  addTeam(id: string, type: TeamType, label: string): TeamNode {
    const size = { ...TEAM_TYPE_SPECS[type].defaultSize };
    const shape: TeamNode = { id, type, label, position: { x: 0, y: 0 }, size };
    this.#doc.nodes.push(shape);
    this.#add({ kind: "team", shape });
    return shape;
  }

  addInteraction(id: string, mode: InteractionMode): InteractionShape {
    const size = { ...INTERACTION_MODE_SPECS[mode].defaultSize };
    const shape: InteractionShape = { id, mode, position: { x: 0, y: 0 }, size };
    this.#doc.interactions.push(shape);
    this.#add({ kind: "interaction", shape });
    return shape;
  }

  addFlow(id: string, label: string): FlowShape {
    const shape: FlowShape = { id, label, position: { x: 0, y: 0 }, size: { ...FLOW_SPEC.defaultSize } };
    this.#doc.flows.push(shape);
    this.#add({ kind: "flow", shape });
    return shape;
  }

  /** `on`: what it notes, a team, an interaction or a flow */
  addAnnotation(id: string, text: string, on?: string): TextAnnotation {
    const shape: TextAnnotation = {
      id,
      text,
      position: { x: 0, y: 0 },
      size: { ...ANNOTATION_SPEC.defaultSize },
      ...(on !== undefined ? { attachedTo: on } : {}),
    };
    this.#doc.annotations.push(shape);
    this.#add({ kind: "annotation", shape });
    return shape;
  }

  #add(element: TopologyElement): void {
    this.#elements.set(element.shape.id, element);
    this.#fresh.add(element.shape.id);
  }

  drop({ shape }: TopologyElement): void {
    this.#dropped.add(shape);
    this.#elements.delete(shape.id);
    this.#fresh.delete(shape.id);
  }

  /** gives the topology a title; false where it has that one */
  setTitle(title: string): boolean {
    if (this.#doc.title === title) return false;
    this.#doc.title = title;
    return true;
  }
}
