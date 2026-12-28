/** A `set` of a batch: the keys of one element it sets and removes, by the element's kind. */
import { cut, joinWords, quoted } from "@miragon/modeler-operations";
import { INTERACTION_MODE_SPECS, type InteractionMode } from "@miragon/team-topologies-schema-model";

import type { BatchOp } from "./batch-op.ts";
import type { InteractionShape, TextAnnotation } from "./draft.ts";
import { ElementWords } from "./element-words.ts";
import type { TopologyElement } from "./elements.ts";
import { SET_KEYS, UNSET_KEYS } from "./ops.ts";
import type { BatchParts } from "./parts.ts";
import { ServiceRules } from "./service-rules.ts";

/** what changed of an element, in the words of its line */
class Changes {
  readonly #record: Record<string, unknown>;
  readonly #said: string[] = [];
  readonly #set: string[] = [];
  readonly #removed: string[] = [];

  constructor({ shape }: TopologyElement) {
    this.#record = shape as unknown as Record<string, unknown>;
  }

  /** the changes, those the line quotes first; undefined where nothing changed */
  get words(): string | undefined {
    const words = [
      ...this.#said,
      ...(this.#set.length > 0 ? [`set ${this.#set.join(", ")}`] : []),
      ...(this.#removed.length > 0 ? [`removed ${this.#removed.join(", ")}`] : []),
    ];
    return words.length > 0 ? words.join("; ") : undefined;
  }

  say(words: string): void {
    this.#said.push(words);
  }

  /** a key the line only names; "" removes it */
  field(key: string, value: string | undefined): void {
    if (value === "") this.remove(key);
    else if (value !== undefined && this.#put(key, value)) this.#set.push(key);
  }

  /** the label, which the line quotes under the name the ops give it; "" removes it */
  label(name: "name" | "label", value: string | undefined): void {
    if (value === undefined || this.#record.label === value) return;
    if (value === "") this.#delete("label", () => this.#removed.push(name));
    else if (this.#put("label", value)) this.say(`${name} ${quoted(value)}`);
  }

  remove(key: string): void {
    this.#delete(key, () => this.#removed.push(key));
  }

  /** what an annotation notes, no more */
  detach(): void {
    this.#delete("attachedTo", () => this.say("detached"));
  }

  #put(key: string, value: string): boolean {
    if (this.#record[key] === value) return false;
    this.#record[key] = value;
    return true;
  }

  #delete(key: string, say: () => void): void {
    if (this.#record[key] === undefined) return;
    delete this.#record[key];
    say();
  }
}

/** what an op's `set` may hold, whatever it names */
type SetValues = Readonly<Partial<Record<string, string>>>;

export class KeyChanges {
  readonly #parts: BatchParts;
  readonly #op: BatchOp;

  constructor(parts: BatchParts, op: BatchOp) {
    this.#parts = parts;
    this.#op = op;
  }

  run(): void {
    const { refs, report } = this.#parts;
    const element = refs.element(this.#op.value.id as string, this.#op);
    const { id } = element.shape;
    const set = (this.#op.value.set ?? {}) as SetValues;
    const unset = (this.#op.value.unset ?? []) as readonly string[];
    this.#checkKeys(element, set, unset);
    const changes = new Changes(element);
    this.#set(element, set, changes);
    for (const key of unset) {
      if (key === "on") changes.detach();
      else changes.remove(key);
    }
    const { words } = changes;
    // named after the change: an interaction whose mode it set, in the new one
    if (words !== undefined) report.changed(id, `${new ElementWords(element).kind} ${cut(id)}: ${words}`);
  }

  #checkKeys(element: TopologyElement, set: SetValues, unset: readonly string[]): void {
    const settable: readonly string[] = SET_KEYS[element.kind];
    const unsettable: readonly string[] = UNSET_KEYS[element.kind];
    const isWrong =
      Object.keys(set).some((key) => set[key] !== undefined && !settable.includes(key)) ||
      unset.some((key) => !unsettable.includes(key));
    if (!isWrong) return;
    const { id } = element.shape;
    const what =
      `${cut(id)} is ${new ElementWords(element).aKind}; set takes ${joinWords(settable)} for it` +
      (unsettable.length > 0 ? ` (unset ${joinWords(unsettable, "or")})` : "");
    throw this.#op.usage(what, [id]);
  }

  #set(element: TopologyElement, set: SetValues, changes: Changes): void {
    switch (element.kind) {
      case "team":
        changes.label("name", set.name);
        for (const key of ["description", "fill", "stroke"]) changes.field(key, set[key]);
        break;
      case "interaction":
        this.#setMode(element.shape, set.mode as InteractionMode | undefined, changes);
        changes.label("label", set.label);
        for (const key of ["fill", "stroke"]) changes.field(key, set[key]);
        break;
      case "flow":
        changes.label("name", set.name);
        break;
      case "annotation":
        this.#setNote(element.shape, set, changes);
        break;
    }
  }

  #setMode(interaction: InteractionShape, mode: InteractionMode | undefined, changes: Changes): void {
    const { id, mode: was } = interaction;
    if (mode === undefined || mode === was) return;
    const { draft, connections } = this.#parts;
    if (mode === "x-as-a-service") new ServiceRules(draft, connections).checkInteraction(id, this.#op);
    interaction.mode = mode;
    // one the batch connected gets the size a connect in that mode gives it; one the topology had keeps its own
    if (draft.fresh.has(id)) interaction.size = { ...INTERACTION_MODE_SPECS[mode].defaultSize };
    changes.say(`mode ${was} -> ${mode}`);
  }

  #setNote(annotation: TextAnnotation, { text, on }: SetValues, changes: Changes): void {
    if (text !== undefined && text !== annotation.text) {
      annotation.text = text;
      changes.say(`text ${quoted(text)}`);
    }
    if (on === undefined) return;
    const target = this.#parts.refs.noted(on, this.#op);
    if (annotation.attachedTo === target) return;
    annotation.attachedTo = target;
    changes.say(`on ${cut(target)}`);
  }
}
