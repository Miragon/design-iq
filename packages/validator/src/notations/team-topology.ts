/**
 * Team Topology (`.tt`, `.ttm.json`): the file parsed with the schema model its canvas opens it
 * with, each error of the notation's findings on a text it refuses an ERROR `team-topology/schema`;
 * on a document it takes, the ends of each interaction read from where it sits, as WARNs.
 */
import { type InteractionEnds, interactionEnds } from "@designiq/notations/team-topology";
import { Topology, type TtDocument } from "@miragon/team-topologies-schema-model";
import { teamTopologiesNotation } from "@miragon/team-topologies-schema-model/notation";

import type { Finding } from "../finding.ts";

/** the Team Topology check of a text that is JSON (the baseline's): the schema model's refusals,
 *  else the WARNs of its interactions */
export function checkTeamTopology(raw: string, file: string): Finding[] {
  let topology: Topology;
  try {
    topology = Topology.parse(raw);
  } catch {
    return teamTopologiesNotation
      .findings(raw)
      .filter((finding) => finding.severity === "error")
      .map(({ message }): Finding => ({ severity: "ERROR", ruleId: "team-topology/schema", file, message }));
  }
  return interactionFindings(topology.document, file);
}

/** at most this many team ids in one interaction finding */
const TEAMS_NAMED = 5;

/** ids in quotes, at most TEAMS_NAMED of them */
function named(ids: readonly string[]): string {
  const more = ids.length > TEAMS_NAMED ? ` and ${ids.length - TEAMS_NAMED} more` : "";
  return `${ids
    .slice(0, TEAMS_NAMED)
    .map((id) => `"${id}"`)
    .join(", ")}${more}`;
}

/** what an unresolved interaction overlaps, in words */
function overlapWords({ overlaps, around = [] }: InteractionEnds): string {
  if (overlaps.length === 0) return "it overlaps no team and lies in no single gap between two";
  const without = around.length > 0 ? `, not counting ${named(around)} drawn around` : "";
  if (overlaps.length === 1) return `it overlaps only ${named(overlaps)}${without && `${without} it`}`;
  return `it overlaps ${overlaps.length} teams: ${named(overlaps)}${without && `${without} others`}`;
}

/**
 * A Team Topology's interactions name no ends: each is a shape placed between
 * the teams it relates (@designiq/notations/team-topology reads them from
 * where it sits). The canvas opens a file whatever its interactions overlap,
 * so these are WARNs, on a document the schema model takes:
 *  - `team-topology/interaction-ends`: one not seated on exactly two teams,
 *    naming the two whose gap it lies in when there is one;
 *  - `team-topology/interaction-duplicate`: a second interaction on a pair;
 *  - `team-topology/interaction-direction`: an x-as-a-service whose upper
 *    team is a platform. The renderer draws the glyph apex up, so the lower
 *    team provides, and the file stores no provider: only the team types
 *    say that the picture is upside down.
 */
function interactionFindings(doc: TtDocument, file: string): Finding[] {
  const types = new Map(doc.nodes.map((team) => [team.id, team.type]));
  const pairs = new Map<string, string>();
  const findings: Finding[] = [];
  const warn = (ruleId: string, message: string): void => {
    findings.push({ severity: "WARN", ruleId, file, message });
  };
  for (const ends of interactionEnds(doc)) {
    const id = ends.id ?? `#${ends.index}`;
    if (ends.seating === "corridor" && ends.between) {
      const [a, b] = ends.between;
      warn(
        "team-topology/interaction-ends",
        `interaction "${id}" sits in the gap between "${a}" and "${b}" without overlapping either: place it over the edges of both`,
      );
    } else if (ends.seating === "unresolved") {
      warn(
        "team-topology/interaction-ends",
        `interaction "${id}" is not seated on two teams (${overlapWords(ends)}), so the teams it connects are unknown`,
      );
    }
    if (!ends.between) continue;
    const [a, b] = ends.between;
    const key = JSON.stringify([a, b].sort());
    const earlier = pairs.get(key);
    if (earlier === undefined) pairs.set(key, id);
    else {
      warn(
        "team-topology/interaction-duplicate",
        `interaction "${id}" connects "${a}" and "${b}", which interaction "${earlier}" connects already`,
      );
    }
    // a provider is named on a stacked pair only, the upper team first
    if (ends.provider !== undefined && types.get(a) === "platform") {
      warn(
        "team-topology/interaction-direction",
        `x-as-a-service interaction "${id}" has the platform team "${a}" above "${b}": the provider sits below the team it serves, so it reads as "${b}" providing to "${a}"`,
      );
    }
  }
  return findings;
}
