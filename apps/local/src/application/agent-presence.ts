/**
 * Where this process's agent works, told to the modelers that have the model open
 * (docs/local-designiq-design.md#agent-records): the use-cases report the agent's
 * calls on one named model file, and the record follows (domain/agent-record.ts
 * says what it holds and for how long). It is written again when an entry has to be
 * renewed or runs out.
 *
 * Only a model-visible call has a RepoAgent (RepoContext.agent): what a person does
 * in a modeler never shows as the agent's work.
 */
import {
  type AgentClient,
  agentUser,
  type AgentWorks,
  live,
  proposed,
  recordNow,
  saved,
  seen,
  withdrawn,
} from "../domain/agent-record.ts";
import type { AgentRecords } from "../ports/agent-records.ts";
import type { StoredText } from "../ports/content-store.ts";
import type { RepoAgent, RepoContext } from "./context.ts";

export interface AgentPresenceOptions {
  readonly records: AgentRecords;
  /** the MCP client, once it introduced itself */
  readonly client: () => AgentClient | undefined;
  /** Unix time in ms (tests) */
  readonly now?: () => number;
}

export class AgentPresence {
  readonly #records: AgentRecords;
  readonly #client: () => AgentClient | undefined;
  readonly #now: () => number;
  #works: AgentWorks = [];
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor({ records, client, now = Date.now }: AgentPresenceOptions) {
    this.#records = records;
    this.#client = client;
    this.#now = now;
  }

  /** the agent in the content repository at `root` (its real path) */
  in(root: string): RepoAgent {
    return {
      seen: (path) => this.#set(seen(this.#works, { root, path }, this.#now())),
      saved: (path, ids) => this.#set(saved(this.#works, { root, path }, ids, this.#now())),
      proposed: (path, ids) => this.#set(proposed(this.#works, { root, path }, ids, this.#now())),
      withdraw: (path) => {
        const works = withdrawn(this.#works, { root, path }, this.#now());
        if (works !== undefined) this.#set(works);
        return works !== undefined;
      },
    };
  }

  #set(works: AgentWorks): void {
    this.#works = works;
    this.#write();
  }

  #write(): void {
    clearTimeout(this.#timer);
    const now = this.#now();
    this.#works = live(this.#works, now);
    const next = recordNow(this.#works, now);
    if (next === undefined) {
      this.#records.write(undefined);
      return;
    }
    this.#records.write({ version: 1, id: this.#records.id, user: agentUser(this.#client()), files: next.files });
    // never what keeps the server running
    this.#timer = setTimeout(() => this.#write(), Math.max(0, next.again - now)).unref();
  }
}

/** the model file a call names, read; from here on the agent shows on it */
export async function readNamed(ctx: RepoContext, path: string): Promise<StoredText> {
  const stored = await ctx.store.read(ctx.repo, path);
  ctx.agent?.seen(stored.path);
  return stored;
}
