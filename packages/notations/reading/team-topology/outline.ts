/**
 * Team Topology's outline (ADR 0011, S1 and decision 16: the reading Miragon/modeler-suite takes into
 * @miragon/team-topologies-operations): a topology's ModelGraph as the reading kit's GraphModel, its teams,
 * interactions, flows and annotations in a block each. An interaction names the two teams it sits on or
 * between in words, read from the canvas by the extract (`extra.between`), never the geometry itself; there is
 * no link, so `ties` and `neighbours` carry which teams an interaction connects. A document that misses its
 * schema can hold any JSON where an id, a name or a type belongs: only strings and numbers are shown, never an
 * object, an id is cut where it enters a text, and a mode is shown only when it is one of the notation's
 * three. designIQ local's outline (apps/local/src/domain/outline/outline.ts) draws its views over it. Pure, no
 * package but the kit's root entry (@miragon/modeler-operations).
 */
import type { Item, ModelGraph, ModelNode, NotationOutline } from "@miragon/modeler-operations";
import { cutText, idOf, str, titleOf } from "@miragon/modeler-operations";

import type { InteractionMode } from "../../team-topology.ts";
import { interactionMode } from "../../team-topology.ts";

/** an interaction's two teams (`extra.between`), `a` the provider when `provides` */
interface Ends {
  readonly a: string;
  readonly b: string;
  readonly provides: boolean;
}

/** an interaction in words: what it connects, and what each of its teams has through it */
class InteractionWords {
  readonly id: string;
  readonly #mode: InteractionMode | undefined;
  readonly #ends: Ends | undefined;

  constructor(node: ModelNode) {
    this.id = idOf(node);
    this.#mode = interactionMode(node.extra?.mode);
    this.#ends = InteractionWords.#endsOf(node);
  }

  static #endsOf({ extra }: ModelNode): Ends | undefined {
    const between = extra?.between;
    if (!Array.isArray(between) || between.length !== 2) return undefined;
    const [first, second] = between.map(str);
    if (first === undefined || second === undefined) return undefined;
    const provider = str(extra?.provider);
    if (provider === second) return { a: second, b: first, provides: true };
    return { a: first, b: second, provides: provider === first };
  }

  /** the teams it connects, none when it is not seated on two */
  teams(): readonly string[] {
    return this.#ends ? [this.#ends.a, this.#ends.b] : [];
  }

  /** "x-as-a-service: a provides to b", "collaboration between a and b" */
  detail(): string {
    const mode = this.#mode;
    if (!this.#ends) return mode ? `${mode}, not seated on two teams` : "not seated on two teams";
    const [a, b] = [cutText(this.#ends.a), cutText(this.#ends.b)];
    if (this.#ends.provides) return `${mode ?? "x-as-a-service"}: ${a} provides to ${b}`;
    return `${mode ? `${mode} ` : ""}between ${a} and ${b}`;
  }

  /** each team it connects, with the other one in words from that team's side */
  neighbours(): ReadonlyArray<readonly [team: string, line: string]> {
    if (!this.#ends) return [];
    const { a, b, provides } = this.#ends;
    const through = `(${cutText(this.id)})`;
    return [a, b].map((team) => {
      const relation = provides ? this.#service(team === a) : `${this.#mode ?? "interaction"} with`;
      return [team, `${relation} ${cutText(team === a ? b : a)} ${through}`];
    });
  }

  #service(isProvider: boolean): string {
    const service = this.#mode ?? "x-as-a-service";
    return isProvider ? `provides ${service} to` : `uses ${service} from`;
  }
}

/** a topology's graph as an outline draws it */
export class TeamTopologyOutline {
  readonly #graph: ModelGraph;

  constructor(graph: ModelGraph) {
    this.#graph = graph;
  }

  model(): NotationOutline {
    const { nodes } = this.#graph;
    const items = nodes.map((n) => TeamTopologyOutline.#item(n));
    const count = (block: string): number => items.filter((item) => item.block === block).length;
    const interactions = nodes
      .filter((n) => TeamTopologyOutline.#typeOf(n) === "interaction")
      .map((n) => new InteractionWords(n));
    return {
      counts: {
        teams: count("teams"),
        interactions: count("interactions"),
        flows: count("flows"),
        annotations: count("annotations"),
      },
      model: {
        title: titleOf(this.#graph),
        blocks: [
          { key: "teams", title: "teams" },
          { key: "interactions", title: "interactions" },
          { key: "flows", title: "flows" },
          { key: "annotations", title: "annotations" },
        ],
        items,
        links: [],
        linkNoun: ["link", "links"],
        ties: interactions.flatMap((words) => words.teams().map((team) => [words.id, team] as const)),
        neighbours: TeamTopologyOutline.#neighbours(interactions),
      },
    };
  }

  static #typeOf(n: ModelNode): string {
    return str(n.type) ?? "team";
  }

  static #item(n: ModelNode): Item {
    const [id, type, name] = [idOf(n), TeamTopologyOutline.#typeOf(n), str(n.name)];
    if (type === "annotation") {
      const on = str(n.extra?.attachedTo);
      return { id, type, block: "annotations", ...(name ? { text: name } : {}), ...(on ? { on } : {}) };
    }
    const named = { ...(name ? { name } : {}) };
    if (type === "interaction") {
      return { id, type, block: "interactions", ...named, detail: new InteractionWords(n).detail() };
    }
    if (type === "flow") return { id, type, block: "flows", ...named };
    const description = str(n.extra?.description);
    return { id, type, block: "teams", ...named, ...(description ? { text: description } : {}) };
  }

  /** what the interactions of each team connect it to, by the team's id */
  static #neighbours(interactions: readonly InteractionWords[]): ReadonlyMap<string, readonly string[]> {
    const neighbours = new Map<string, string[]>();
    for (const [team, line] of interactions.flatMap((words) => words.neighbours())) {
      const lines = neighbours.get(team);
      if (lines) lines.push(line);
      else neighbours.set(team, [line]);
    }
    return neighbours;
  }
}
