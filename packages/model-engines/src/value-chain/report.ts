/**
 * What a batch of Value Chain operations did, in lines of ids (cut as the outline
 * cuts them), kind words, names and key names, and the ids it declares, whole, for
 * the gate's safety net.
 */
import { type At, cut, joinWords } from "@miragon/modeler-operations";

/** a batch's report, and the ids of what it touched */
interface BatchResult {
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

/** a format line in its place; some get their words after the lines that follow them */
interface Line {
  readonly text: string;
}

/** the line of an op, in its place before the lines of what the op pushes, said once the op knows where it ends */
class LateLine implements Line {
  #text = "";

  get text(): string {
    return this.#text;
  }

  say(text: string): void {
    this.#text = text;
  }
}

/** an element pushed one way: one line, naming everything it was pushed for */
class PushLine implements Line {
  readonly #id: string;
  readonly #way: "right" | "left";
  readonly #causes: string[] = [];

  constructor(id: string, way: "right" | "left") {
    this.#id = id;
    this.#way = way;
  }

  addCause(cause: string): void {
    if (!this.#causes.includes(cause)) this.#causes.push(cause);
  }

  get text(): string {
    const moved = `moved ${cut(this.#id)} ${this.#way}`;
    if (this.#way === "right") return `${moved} to make room for ${this.#causeWords}`;
    return `${moved} to close the ${this.#causes.length === 1 ? "gap" : "gaps"} ${this.#causeWords} left`;
  }

  /** at most three causes, then how many more */
  get #causeWords(): string {
    const causes = this.#causes;
    if (causes.length <= 3) return joinWords(causes.map((c) => cut(c)));
    const [first, second] = causes as [string, string];
    return `${cut(first)}, ${cut(second)} and ${causes.length - 2} more`;
  }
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
  readonly #lines: Line[] = [];
  /** the lines of pushed elements, by way and id */
  readonly #pushes = new Map<string, PushLine>();
  /** the op that made an element or a connection, by id */
  readonly #makers = new Map<string, At>();
  readonly #named = new Set<string>();

  get result(): BatchResult {
    return { ...this.#out, format: this.#lines.map((l) => l.text) };
  }

  /** the ids the format lines of the drawing name, and the ids that are gone: the rounding's lines leave them out */
  get named(): ReadonlySet<string> {
    return this.#named;
  }

  created(id: string, line: string, at: At): void {
    this.#out.created.push(line);
    this.#out.ids.created.push(id);
    this.#makers.set(id, at);
  }

  /** the op that made `id`, for a finding on the output */
  makerOf(id: string): At | undefined {
    return this.#makers.get(id);
  }

  changed(id: string, line: string): void {
    this.#out.changed.push(line);
    this.#out.ids.changed.push(id);
  }

  /** a change of the value chain itself, which declares no element */
  changedChain(line: string): void {
    this.#out.changed.push(line);
  }

  removed(id: string, line: string): void {
    this.#out.removed.push(line);
    this.#out.ids.removed.push(id);
    this.#named.add(id);
  }

  /** an id an op of the batch removed */
  hasRemoved(id: string): boolean {
    return this.#out.ids.removed.includes(id);
  }

  note(line: string): void {
    this.#out.notes.push(line);
  }

  alias(as: string, id: string): void {
    this.#out.aliases[as] = id;
  }

  /** what an op did to the drawing */
  drew(text: string): void {
    this.#lines.push({ text });
  }

  /** the op's next line, whose words it says later */
  later(): LateLine {
    const line = new LateLine();
    this.#lines.push(line);
    return line;
  }

  /** an element pushed `way` for `cause`, the element that needs room or left a gap */
  pushed(id: string, way: "right" | "left", cause: string): void {
    const key = `${way} ${id}`;
    let line = this.#pushes.get(key);
    if (line === undefined) {
      line = new PushLine(id, way);
      this.#pushes.set(key, line);
      this.#lines.push(line);
    }
    line.addCause(cause);
  }

  /** an element or a connection a line of the finished drawing names */
  names(id: string): void {
    this.#named.add(id);
  }
}
