/**
 * Team Topology's derived view (ADR 0011, S1: the reading Miragon/modeler-suite takes into
 * @miragon/team-topologies-operations): how many teams, interactions, flows and annotations the topology has,
 * as counts and a summary line, and the four lists in `detail`. @designiq/notations/derive dispatches to it.
 * Pure and browser-safe (designIQ's web app loads it with derive.ts): no package but the kit's root entry
 * (@miragon/modeler-operations).
 */
import type { DerivedView, ModelGraph, ModelNode } from "@miragon/modeler-operations";
import { counted } from "@miragon/modeler-operations";

/** the placed shapes that are no team; every other node is one, whatever its type */
const OTHER_SHAPES: ReadonlySet<string> = new Set(["interaction", "flow", "annotation"]);

/** what a topology's graph says at a glance */
export class TeamTopologyView {
  readonly #graph: ModelGraph;

  constructor(graph: ModelGraph) {
    this.#graph = graph;
  }

  derived(): DerivedView {
    const teams = this.#graph.nodes.filter((n) => !OTHER_SHAPES.has(n.type));
    const [interactions, flows] = [this.#ofType("interaction"), this.#ofType("flow")];
    const annotations = this.#ofType("annotation");
    const always = { teams: teams.length, interactions: interactions.length };
    const stats = { ...always, flows: flows.length, annotations: annotations.length };
    const title = this.#graph.meta?.title;
    return {
      notation: "team-topologies",
      name: typeof title === "string" ? title : null,
      summary: `Team Topology with ${counted({ ...always, ...TeamTopologyView.#present(stats) })}`,
      stats,
      // the .tt file's own field names: an agent reads the same words in the file
      detail: {
        teams: teams.map((n) => ({
          id: n.id,
          label: n.name ?? null,
          type: n.type,
          description: n.extra?.description ?? null,
        })),
        interactions: interactions.map((n) => ({ id: n.id, label: n.name ?? null, mode: n.extra?.mode ?? null })),
        flows: flows.map((n) => ({ id: n.id, label: n.name ?? null })),
        annotations: annotations.map((n) => ({
          id: n.id,
          text: n.name ?? null,
          attachedTo: n.extra?.attachedTo ?? null,
        })),
      },
    };
  }

  #ofType(type: string): ModelNode[] {
    return this.#graph.nodes.filter((n) => n.type === type);
  }

  /** most topologies have neither flows nor annotations, and "..., 0 flows, 0 annotations" reads as noise */
  static #present(stats: Readonly<Record<string, number>>): Record<string, number> {
    return Object.fromEntries(Object.entries(stats).filter(([, count]) => count > 0));
  }
}
