/**
 * The Team Topology engine's new ids (docs/local-designiq-phase-2.md, 4.4): a
 * team `team_<slug>` and a flow `flow_<slug>` of its name, an interaction
 * `int_<a>_<b>` of its ends' ids without their `team_`, an annotation
 * `ann_<target suffix>` of the id it notes without its prefix; each part of an id
 * at most PART_CAP characters, a collision numbered `_2`. An id the canvas
 * reserves (the diagram's own, a diagram-js root's, a built-in object property,
 * the connector of an annotation) is never taken (the schema model's
 * Topology.idProblems).
 */
import { freeId, idFromName, slugOf } from "@miragon/modeler-operations";
import { associationId, createTeamNode, Topology } from "@miragon/team-topologies-schema-model";

/**
 * the most of an end's id a derived id carries: two parts and the prefix stay
 * well within the 120 characters the outline shows of an id, so a derived id
 * never carries the tail of a long id that the outline hides
 */
const PART_CAP = 40;

/** the prefixes a part of a derived id leaves out */
const PREFIXES = ["team_", "int_", "flow_", "ann_"] as const;

export class NewIds {
  readonly #isTaken: (id: string) => boolean;

  /** `isTaken`: whether an element has an id at the time it is asked */
  constructor(isTaken: (id: string) => boolean) {
    this.#isTaken = isTaken;
  }

  /** whether `id` is reserved by the canvas, whatever else the topology holds */
  static isReserved(id: string): boolean {
    const empty = Topology.empty().document;
    const team = { ...createTeamNode("stream-aligned", { x: 0, y: 0 }), id };
    return Topology.of({ ...empty, nodes: [team] }).idProblems().length > 0;
  }

  /** the annotation whose connector the canvas would give `id`, if there is one */
  static connectorOf(id: string, isAnnotation: (id: string) => boolean): string | undefined {
    const prefix = associationId("");
    if (!id.startsWith(prefix)) return undefined;
    const annotation = id.slice(prefix.length);
    return isAnnotation(annotation) ? annotation : undefined;
  }

  team(name: string): string {
    return idFromName("team_", name, this.#isTaken, NewIds.isReserved);
  }

  flow(name: string): string {
    return idFromName("flow_", name, this.#isTaken, NewIds.isReserved);
  }

  /** from its ends' ids, the provider's or the facilitator's first (`int_platform_checkout`), else the two in their order */
  interaction(a: string, b: string): string {
    return freeId(`int_${NewIds.#part(a, "team")}_${NewIds.#part(b, "team")}`, this.#isTaken, NewIds.isReserved);
  }

  /** from the id of what it notes: its connector's id must be free too */
  annotation(on: string): string {
    const isReserved = (id: string): boolean => NewIds.isReserved(id) || this.#isTaken(associationId(id));
    return freeId(`ann_${NewIds.#part(on, "note")}`, this.#isTaken, isReserved);
  }

  /** a part of a derived id: `id` without its prefix, as a slug, else `fallback` */
  static #part(id: string, fallback: string): string {
    const prefix = PREFIXES.find((p) => id.startsWith(p) && id.length > p.length) ?? "";
    return slugOf(id.slice(prefix.length)).slice(0, PART_CAP).replace(/_+$/, "") || fallback;
  }
}
