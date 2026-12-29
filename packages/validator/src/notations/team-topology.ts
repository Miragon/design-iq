/**
 * Team Topology (`.tt`, `.ttm.json`): the findings of its reading (TeamTopologyFindings of
 * @designiq/notations, ADR 0011, S1) in the validator's words. What the schema model its canvas opens it
 * with refuses is an ERROR `team-topology/schema`, whose message names the place itself; on a document it
 * takes, what its interactions leave open is a WARN:
 *  - `team-topology/interaction-ends`: one not seated on exactly two teams, naming the two whose gap it
 *    lies in when there is one;
 *  - `team-topology/interaction-duplicate`: a second interaction on a pair;
 *  - `team-topology/interaction-direction`: an x-as-a-service whose upper team is a platform.
 * The rule ids stay literals here, where rule-ids.test.ts finds them.
 */
import { type TeamTopologyFindingCode, TeamTopologyFindings } from "@designiq/notations/reading/team-topology/findings";

import type { Finding } from "../finding.ts";

const RULE_IDS: Readonly<Record<TeamTopologyFindingCode, string>> = {
  "document-unreadable": "team-topology/schema",
  "interaction-misplaced": "team-topology/interaction-ends",
  "interaction-teams-unreadable": "team-topology/interaction-ends",
  "interaction-duplicate": "team-topology/interaction-duplicate",
  "provider-misplaced": "team-topology/interaction-direction",
};

export function checkTeamTopology(raw: string, file: string): Finding[] {
  return new TeamTopologyFindings(raw)
    .all()
    .map(({ severity, code, message }) => ({ severity, ruleId: RULE_IDS[code], file, message }));
}
