/**
 * Team Topology's extract (ADR 0011, S1: the reading Miragon/modeler-suite takes into
 * @miragon/team-topologies-operations): a `.tt` text as the reading kit's ModelGraph, under the suite's
 * notation id, "team-topologies" (decision 7; designIQ's extract.ts puts its own back). Plain JSON and the
 * ends of the interactions, no schema model: the SPA and the published MCP server load it with extract.ts.
 *
 * The document is `{ version, title, nodes, interactions, flows, annotations }`
 * (@miragon/team-topologies-schema-model TtDocument). A team is a node. An interaction is a shape of its own,
 * placed between the teams it connects, with a `mode` (collaboration, x-as-a-service, facilitating) and no
 * endpoints: the relation is spatial, so it is a node too, never an edge. The teams it connects are read from
 * where it sits (interactionEnds): `between` names the two it is seated on, or lies in the gap between, and
 * `provider` the lower one of an x-as-a-service; an interaction that resolves to no pair names neither. A flow
 * of change and an annotation are placed shapes too: the flow is named by its label, the annotation by its text.
 */
import type { ModelGraph, ModelNode } from "@miragon/modeler-operations";

import type { InteractionEnds } from "../../team-topology.ts";
import { interactionEnds } from "../../team-topology.ts";

/** the parsed file: a file the schema refuses can hold any JSON in each field */
interface TopologyFile {
  readonly version?: unknown;
  readonly title?: unknown;
  readonly nodes?: unknown;
  readonly interactions?: unknown;
  readonly flows?: unknown;
  readonly annotations?: unknown;
}

/**
 * What the graph takes of a team, an interaction, a flow or an annotation, with the types the schema wants.
 * Nothing is checked here: the graph hands on what the file holds, as it is.
 */
interface Shape {
  readonly id: string;
  readonly type?: string | null;
  readonly label?: string | null;
  readonly name?: string;
  readonly description?: string;
  readonly mode?: string;
  readonly text?: string;
  readonly attachedTo?: string;
}

/** the version whose interactions were edges between teams, without geometry */
const EDGE_INTERACTIONS_VERSION = 1;

/** a `.tt` text, read without its schema model */
export class TeamTopologySource {
  readonly #raw: string;

  constructor(raw: string) {
    this.#raw = raw;
  }

  /**
   * What is no list is an empty one. A text that is no JSON, the document `null` and a team that is null have
   * no graph: this throws.
   */
  graph(): ModelGraph {
    const file = JSON.parse(this.#raw) as TopologyFile;
    const teams = TeamTopologySource.#list(file.nodes).map((team) => TeamTopologySource.#team(team));
    const interactions = TeamTopologySource.#interactions(file);
    const flows = TeamTopologySource.#objects(file.flows).map((flow) => TeamTopologySource.#flow(flow));
    const attachable = new Set([...teams, ...interactions, ...flows].map((node) => node.id));
    const annotations = TeamTopologySource.#objects(file.annotations).map((annotation) =>
      TeamTopologySource.#annotation(annotation, attachable),
    );
    return {
      notation: "team-topologies",
      nodes: [...teams, ...interactions, ...flows, ...annotations],
      edges: [],
      meta: { title: TeamTopologySource.#text(file.title) ?? null },
    };
  }

  static #team(team: Shape): ModelNode {
    return {
      id: team.id,
      type: team.type ?? "team",
      name: team.label ?? team.name,
      extra: team.description ? { description: team.description } : undefined,
    };
  }

  /**
   * The schema model drops the edges of a version 1 file, so they are no nodes. In any other file, one without
   * a version included, it refuses an interaction without geometry instead: that one stays in the view of the
   * file its finding names.
   */
  static #interactions(file: TopologyFile): ModelNode[] {
    const ends = new Map(interactionEnds(file).map((end) => [end.index, end]));
    return TeamTopologySource.#list(file.interactions).flatMap((interaction, index) => {
      if (!TeamTopologySource.#isObject(interaction)) return [];
      const isPlaced = "position" in interaction && "size" in interaction;
      if (file.version === EDGE_INTERACTIONS_VERSION && !isPlaced) return [];
      return [TeamTopologySource.#interaction(interaction, ends.get(index))];
    });
  }

  static #interaction(interaction: Shape, ends: InteractionEnds | undefined): ModelNode {
    const { between, provider } = ends ?? {};
    return {
      id: interaction.id,
      type: "interaction",
      name: interaction.label as string | undefined,
      extra: {
        mode: interaction.mode,
        ...(between ? { between: [...between] } : {}),
        ...(provider ? { provider } : {}),
      },
    };
  }

  static #flow(flow: Shape): ModelNode {
    return { id: flow.id, type: "flow", name: TeamTopologySource.#text(flow.label) };
  }

  /**
   * It is attached to a team, an interaction or a flow of the graph or to nothing: the renderer's importer
   * drops any other connector, so the canvas shows the note unattached.
   */
  static #annotation({ id, text, attachedTo }: Shape, attachable: ReadonlySet<string>): ModelNode {
    return {
      id,
      type: "annotation",
      name: TeamTopologySource.#text(text),
      extra: typeof attachedTo === "string" && attachable.has(attachedTo) ? { attachedTo } : undefined,
    };
  }

  static #list(value: unknown): readonly Shape[] {
    return Array.isArray(value) ? (value as Shape[]) : [];
  }

  static #objects(value: unknown): readonly Shape[] {
    return TeamTopologySource.#list(value).filter((entry) => TeamTopologySource.#isObject(entry));
  }

  static #isObject(value: unknown): value is object {
    return value !== null && typeof value === "object";
  }

  /** a label, a text or a title that is no string, or an empty one, names nothing */
  static #text(value: unknown): string | undefined {
    return typeof value === "string" && value !== "" ? value : undefined;
  }
}
