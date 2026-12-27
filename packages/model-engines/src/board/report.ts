/**
 * What a batch of Board operations did, in lines of ids (cut as the outline cuts
 * them), kind words, names and key names, and the ids it declares for the gate's
 * safety net.
 */

/** a batch's report, and the ids of the elements it touched */
export interface BatchResult {
  readonly created: readonly string[];
  readonly changed: readonly string[];
  readonly removed: readonly string[];
  readonly notes: readonly string[];
  readonly format: readonly string[];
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
    format: [] as string[],
    aliases: {} as Record<string, string>,
    ids: { created: [] as string[], changed: [] as string[], removed: [] as string[] },
  };

  get result(): BatchResult {
    return this.#out;
  }

  created(id: string, line: string): void {
    this.#out.created.push(line);
    this.#out.ids.created.push(id);
  }

  changed(id: string, line: string): void {
    this.#out.changed.push(line);
    this.#out.ids.changed.push(id);
  }

  /** a change of the board itself, which declares no element */
  changedBoard(line: string): void {
    this.#out.changed.push(line);
  }

  removed(id: string, line: string): void {
    this.#out.removed.push(line);
    this.#out.ids.removed.push(id);
  }

  /** an id an op of the batch removed */
  hasRemoved(id: string): boolean {
    return this.#out.ids.removed.includes(id);
  }

  note(line: string): void {
    this.#out.notes.push(line);
  }

  /** what an op did to the drawing */
  drew(...lines: readonly string[]): void {
    this.#out.format.push(...lines);
  }

  alias(as: string, id: string): void {
    this.#out.aliases[as] = id;
  }
}
