/** The fields of a board's elements that a `set` changes. */
import { quoted } from "@miragon/modeler-operations";

import type { BoardDoc } from "./doc.ts";
import { ElementWords } from "./elements.ts";

/** the keys `set` takes per noun, as a refusal names them */
const KEYS: Readonly<Record<string, readonly string[]>> = {
  note: ["text", "color"],
  group: ["name"],
  arrow: ["label"],
  "model node": ["file"],
};

/** the fields of an element that one op sets, and what it changed */
export class FieldEdit {
  readonly #doc: BoardDoc;
  readonly #id: string;
  readonly #parts: string[] = [];

  constructor(doc: BoardDoc, id: string) {
    this.#doc = doc;
    this.#id = id;
  }

  /** the keys the element takes */
  get keys(): readonly string[] {
    return KEYS[this.#doc.words(this.#id).noun] ?? [];
  }

  /** the changes in words, none where the element holds every value already */
  get parts(): readonly string[] {
    return this.#parts;
  }

  /** `values` by the op's keys, the file as the repository's path of it */
  set({ text, color, name, label, file }: Readonly<Record<string, string | undefined>>): void {
    const [doc, id] = [this.#doc, this.#id];
    if (text !== undefined && doc.setText(id, text)) {
      this.#parts.push(`text ${quoted(ElementWords.firstLine(text) ?? "")}`);
    }
    if (color !== undefined && doc.setColor(id, color === "plain" ? undefined : color)) {
      this.#parts.push(`color ${color}`);
    }
    if (name !== undefined && doc.setText(id, name)) this.#parts.push(`name ${quoted(name)}`);
    if (label !== undefined && doc.setLabel(id, label === "" ? undefined : label)) {
      this.#parts.push(label === "" ? "removed label" : `label ${quoted(label)}`);
    }
    if (file !== undefined && doc.setFile(id, file)) this.#parts.push(`file ${quoted(file)}`);
  }
}
