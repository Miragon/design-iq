/**
 * What a batch of Team Topology operations did, in lines of ids (cut as the outline
 * cuts them), kind words, names and key names, and the ids whose name, kind or pair
 * it changed, whole, for the gate's safety net.
 */
import { cut } from "@miragon/modeler-operations";

/** a batch's report, and the ids of what it touched */
interface BatchResult {
  readonly created: readonly string[];
  readonly changed: readonly string[];
  readonly removed: readonly string[];
  readonly notes: readonly string[];
  readonly aliases: Readonly<Record<string, string>>;
  readonly ids: {
    readonly created: readonly string[];
    readonly changed: readonly string[];
    readonly removed: readonly string[];
  };
}

/** the report of a batch while its ops run */
export class BatchReport {
  readonly #out = {
    created: [] as string[],
    changed: [] as string[],
    removed: [] as string[],
    notes: [] as string[],
    aliases: {} as Record<string, string>,
    ids: { created: [] as string[], changed: [] as string[], removed: [] as string[] },
  };
  /** the ids of what changed: each is declared once, however many lines name it */
  readonly #changed = new Set<string>();

  get result(): BatchResult {
    return this.#out;
  }

  created(id: string, line: string): void {
    this.#out.created.push(line);
    this.#out.ids.created.push(id);
  }

  changed(id: string, line: string): void {
    this.#out.changed.push(line);
    if (this.#changed.has(id)) return;
    this.#changed.add(id);
    this.#out.ids.changed.push(id);
  }

  /** a change of the topology itself, which declares no element */
  changedTopology(line: string): void {
    this.#out.changed.push(line);
  }

  removed(id: string, line: string): void {
    this.#out.removed.push(line);
    this.#out.ids.removed.push(id);
  }

  /** whether an op of the batch removed something of that id */
  hasRemoved(id: string): boolean {
    return this.#out.ids.removed.includes(id);
  }

  note(line: string): void {
    this.#out.notes.push(line);
  }

  alias(as: string, id: string): void {
    this.#out.aliases[as] = cut(id);
  }
}
