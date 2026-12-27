/** What the operations of a batch work with, each part over the same value chain and report. */
import type { ToolWords } from "@miragon/modeler-operations";

import type { Chain } from "./chain.ts";
import { BatchConnections } from "./connections.ts";
import { ChainDraft } from "./draft.ts";
import { NewIds } from "./ids.ts";
import { ChainRefs } from "./refs.ts";
import { BatchReport } from "./report.ts";
import { Room } from "./room.ts";

export class BatchParts {
  readonly draft: ChainDraft;
  readonly report: BatchReport;
  readonly refs: ChainRefs;
  readonly ids: NewIds;
  readonly connections: BatchConnections;
  readonly room: Room;

  constructor(chain: Chain, words: ToolWords) {
    this.draft = new ChainDraft(chain);
    this.report = new BatchReport();
    this.refs = new ChainRefs(this.draft, this.report);
    this.ids = new NewIds((id) => this.draft.holds(id));
    this.connections = new BatchConnections(this.draft, this.ids, this.report);
    this.room = new Room(this.draft, this.report, words);
  }
}
