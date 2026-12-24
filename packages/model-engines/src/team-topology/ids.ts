/**
 * The Team Topology engine's new ids (docs/local-designiq-phase-2.md, 4.4): a
 * team `team_<slug>` and a flow `flow_<slug>` of its name, an interaction
 * `int_<a>_<b>` of its ends' ids without their `team_` (the provider or the
 * facilitator first: `int_platform_checkout`), an annotation `ann_<target
 * suffix>` of the id it notes without its prefix; each part of an id at most 40
 * characters, a collision numbered `_2`. An id the canvas reserves (the
 * diagram's own, a diagram-js root's, a built-in object property, the connector
 * of an annotation) is never taken (the schema model's Topology.idProblems).
 */
import { freeId, idFromName, slugOf } from "@miragon/modeler-operations";
import { associationId, createTeamNode, Topology } from "@miragon/team-topologies-schema-model";

/** whether `id` is reserved by the canvas, whatever else the topology holds */
export const reservedId = (id: string): boolean => {
  const empty = Topology.empty().document;
  const team = { ...createTeamNode("stream-aligned", { x: 0, y: 0 }), id };
  return Topology.of({ ...empty, nodes: [team] }).idProblems().length > 0;
};

/** the annotation whose connector's id `id` would be, if one of `annotations` has it */
export function connectorOf(id: string, isAnnotation: (id: string) => boolean): string | undefined {
  const prefix = associationId("");
  if (!id.startsWith(prefix)) return undefined;
  const annotation = id.slice(prefix.length);
  return isAnnotation(annotation) ? annotation : undefined;
}

/** a new team's id */
export const teamId = (name: string, taken: (id: string) => boolean): string =>
  idFromName("team_", name, taken, reservedId);

/** a new flow's id */
export const flowId = (name: string, taken: (id: string) => boolean): string =>
  idFromName("flow_", name, taken, reservedId);

/**
 * the most of an end's id a derived id carries: two parts and the prefix stay
 * well within the 120 characters the outline shows of an id, so a derived id
 * never carries the tail of a long id that the outline hides
 */
const PART_CAP = 40;

/** the prefixes a part of a derived id leaves out */
const PREFIXES = ["team_", "int_", "flow_", "ann_"] as const;

/** a part of a derived id: `id` without its prefix, as a slug, at most PART_CAP characters, else `fallback` */
const partOf = (id: string, fallback: string): string => {
  const prefix = PREFIXES.find((p) => id.startsWith(p) && id.length > p.length);
  return (
    slugOf(prefix ? id.slice(prefix.length) : id)
      .slice(0, PART_CAP)
      .replace(/_+$/, "") || fallback
  );
};

/** a new interaction's id, from its ends (the provider or the facilitator first, else the two in their order) */
export const interactionId = (a: string, b: string, taken: (id: string) => boolean): string =>
  freeId(`int_${partOf(a, "team")}_${partOf(b, "team")}`, taken, reservedId);

/** a new annotation's id, from what it notes: its connector's id must be free too */
export const annotationId = (on: string, taken: (id: string) => boolean): string =>
  freeId(`ann_${partOf(on, "note")}`, taken, (id) => reservedId(id) || taken(associationId(id)));
