/**
 * Team Topology's findings (ADR 0011, S1: the reading Miragon/modeler-suite takes into
 * @miragon/team-topologies-operations): a `.tt` text read with the schema model its canvas opens it with. What
 * the schema model refuses, a text that is no JSON included, is an ERROR `document-unreadable` per error of the
 * notation's own findings, in their words, which name the place in the document. On a document it takes, the ends
 * of each interaction are read from where it sits (interactionEnds); the canvas opens a file whatever its
 * interactions overlap, so these are WARNs:
 *
 *  - `interaction-misplaced`: it lies in the gap between two teams, not over their edges, where the notation
 *    places it, and is read as if it were there;
 *  - `interaction-teams-unreadable`: its place names no two teams, so what it connects is unknown;
 *  - `interaction-duplicate`: a second interaction on a pair;
 *  - `provider-misplaced`: an x-as-a-service whose upper team is a platform. The renderer draws the glyph apex
 *    up, so the lower team provides, and the file stores no provider: only the team types say that the picture
 *    is upside down.
 *
 * The host gives them its rule ids (designIQ's validator: packages/validator/src/notations/team-topology.ts).
 * It loads the schema model, so it is a module of its own, which neither the SPA nor the published MCP server
 * loads.
 */
import type { ReadingFinding } from "@miragon/modeler-operations";
import type { TeamType, TtDocument } from "@miragon/team-topologies-schema-model";
import { Topology } from "@miragon/team-topologies-schema-model";
import { teamTopologiesNotation } from "@miragon/team-topologies-schema-model/notation";

import type { InteractionEnds } from "../../team-topology.ts";
import { interactionEnds } from "../../team-topology.ts";

/** the codes of this reading's findings, in the suite's grammar `<subject>-<problem>` */
export const TEAM_TOPOLOGY_FINDING_CODES = [
  "document-unreadable",
  "interaction-misplaced",
  "interaction-teams-unreadable",
  "interaction-duplicate",
  "provider-misplaced",
] as const;
export type TeamTopologyFindingCode = (typeof TEAM_TOPOLOGY_FINDING_CODES)[number];

/** a finding on a topology; it has no path, as the schema model gives a place in its message alone */
export interface TeamTopologyFinding extends ReadingFinding {
  readonly code: TeamTopologyFindingCode;
}

/** at most this many team ids in one finding */
const TEAMS_NAMED = 5;

/** what the interactions of a document leave open or draw twice */
class InteractionFindings {
  readonly #document: TtDocument;
  readonly #types: ReadonlyMap<string, TeamType>;

  constructor(document: TtDocument) {
    this.#document = document;
    this.#types = new Map(document.nodes.map((team) => [team.id, team.type]));
  }

  all(): TeamTopologyFinding[] {
    const firstOnPair = new Map<string, string>();
    return interactionEnds(this.#document).flatMap((ends) => {
      const id = ends.id ?? `#${ends.index}`;
      return [
        InteractionFindings.#place(id, ends),
        InteractionFindings.#duplicate(id, ends, firstOnPair),
        this.#direction(id, ends),
      ].filter((finding) => finding !== undefined);
    });
  }

  static #place(id: string, ends: InteractionEnds): TeamTopologyFinding | undefined {
    if (ends.seating === "corridor" && ends.between) {
      const [a, b] = ends.between;
      return InteractionFindings.#warn(
        "interaction-misplaced",
        `interaction "${id}" sits in the gap between "${a}" and "${b}" without overlapping either: place it over the edges of both`,
      );
    }
    if (ends.seating !== "unresolved") return undefined;
    return InteractionFindings.#warn(
      "interaction-teams-unreadable",
      `interaction "${id}" is not seated on two teams (${InteractionFindings.#overlapWords(ends)}), so the teams it connects are unknown`,
    );
  }

  /** `firstOnPair`: the first interaction on each pair of teams, which this one becomes on a pair without one */
  static #duplicate(
    id: string,
    { between }: InteractionEnds,
    firstOnPair: Map<string, string>,
  ): TeamTopologyFinding | undefined {
    if (!between) return undefined;
    const [a, b] = between;
    const pair = JSON.stringify([a, b].sort());
    const first = firstOnPair.get(pair);
    if (first === undefined) {
      firstOnPair.set(pair, id);
      return undefined;
    }
    return InteractionFindings.#warn(
      "interaction-duplicate",
      `interaction "${id}" connects "${a}" and "${b}", which interaction "${first}" connects already`,
    );
  }

  /** a provider is named on a stacked pair only, the upper team first */
  #direction(id: string, { between, provider }: InteractionEnds): TeamTopologyFinding | undefined {
    if (!between || provider === undefined || this.#types.get(between[0]) !== "platform") return undefined;
    const [a, b] = between;
    return InteractionFindings.#warn(
      "provider-misplaced",
      `x-as-a-service interaction "${id}" has the platform team "${a}" above "${b}": the provider sits below the team it serves, so it reads as "${b}" providing to "${a}"`,
    );
  }

  /** what an interaction whose teams do not read overlaps */
  static #overlapWords({ overlaps, around = [] }: InteractionEnds): string {
    if (overlaps.length === 0) return "it overlaps no team and lies in no single gap between two";
    const named = InteractionFindings.#named(overlaps);
    const without = around.length > 0 ? `, not counting ${InteractionFindings.#named(around)} drawn around` : "";
    if (overlaps.length === 1) return `it overlaps only ${named}${without && `${without} it`}`;
    return `it overlaps ${overlaps.length} teams: ${named}${without && `${without} others`}`;
  }

  static #named(ids: readonly string[]): string {
    const quoted = ids.slice(0, TEAMS_NAMED).map((id) => `"${id}"`);
    const more = ids.length > TEAMS_NAMED ? ` and ${ids.length - TEAMS_NAMED} more` : "";
    return `${quoted.join(", ")}${more}`;
  }

  static #warn(code: TeamTopologyFindingCode, message: string): TeamTopologyFinding {
    return { severity: "WARN", code, message };
  }
}

/** what is wrong with a `.tt` text */
export class TeamTopologyFindings {
  readonly #raw: string;

  constructor(raw: string) {
    this.#raw = raw;
  }

  /** a blank text is a new, empty topology, as on the canvas: nothing is wrong with it */
  all(): TeamTopologyFinding[] {
    let topology: Topology;
    try {
      topology = Topology.parse(this.#raw);
    } catch {
      return this.#refusals();
    }
    return new InteractionFindings(topology.document).all();
  }

  /** a warning of the notation (a connector the canvas drops) is no refusal */
  #refusals(): TeamTopologyFinding[] {
    return teamTopologiesNotation
      .findings(this.#raw)
      .filter(({ severity }) => severity === "error")
      .map(({ message }) => ({ severity: "ERROR", code: "document-unreadable", message }));
  }
}
