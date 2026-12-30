/**
 * The record of this process's agent (api/design-iq-agents.ts): one small file an
 * open modeler reads to show where the agent works. The file-system adapter
 * (adapters/fs/agent-records.ts) implements it.
 *
 * A convenience, never a reason to delay or fail a call: no method throws or
 * waits, and a write that fails is one log line per process, which whereami repeats.
 */
import type { AgentRecord } from "../../api/design-iq-agents.ts";

export interface AgentRecords {
  /** the folder of the records (whereami shows it) */
  readonly dir: string;
  /** this process's record: its id, and its file's name without ".json" */
  readonly id: string;
  /** writes the record soon, over the one before; undefined removes it. A newer call wins over one not written yet */
  write(record: AgentRecord | undefined): void;
  /** removes the record now and writes none after that: the session is over */
  close(): void;
  /** how the last write ended: undefined before the first one */
  lastWrite(): { readonly ok: true } | { readonly ok: false; readonly code: string } | undefined;
}
