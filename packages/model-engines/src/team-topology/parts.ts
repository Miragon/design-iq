/** What the operations of a batch work with, each part over the same topology and report. */
import { Connections } from "./connections.ts";
import type { TtDocument } from "./draft.ts";
import { ElementIds } from "./element-ids.ts";
import { PlacementRequests } from "./placement-requests.ts";
import { TopologyRefs } from "./refs.ts";
import { RemovedTeams } from "./removed-teams.ts";
import { BatchReport } from "./report.ts";
import { TopologyDraft } from "./topology-draft.ts";

export class BatchParts {
  readonly draft: TopologyDraft;
  readonly report = new BatchReport();
  readonly refs: TopologyRefs;
  readonly ids: ElementIds;
  readonly connections: Connections;
  readonly requests = new PlacementRequests();
  readonly removedTeams = new RemovedTeams();

  constructor(doc: TtDocument) {
    this.draft = new TopologyDraft(doc);
    this.refs = new TopologyRefs(this.draft, this.report);
    this.ids = new ElementIds(this.draft);
    this.connections = new Connections(this.draft);
  }
}
