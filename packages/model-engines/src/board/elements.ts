/**
 * The elements of a board in the words of a report: a node's or an arrow's kind
 * and its name, read from its attributes alone.
 */
import { isEdgeAttrs } from "@miragon/board-schema-model";

/** an element's attributes, as the file holds them (its id is the key it is filed under) */
export type Attrs = Readonly<Record<string, unknown>>;

/** a node's noun, by its type */
const NOUNS: Readonly<Record<string, string>> = {
  model: "model node",
  text: "note",
  image: "image",
  group: "group",
};

/** a node or an arrow in the words of a report */
export class ElementWords {
  readonly #attrs: Attrs;

  constructor(attrs: Attrs) {
    this.#attrs = attrs;
  }

  /** its kind: "arrow", or a node's by its type, "node" for a type the canvas does not know */
  get noun(): string {
    if (isEdgeAttrs(this.#attrs)) return "arrow";
    const { type } = this.#attrs;
    return typeof type === "string" && Object.hasOwn(NOUNS, type) ? NOUNS[type]! : "node";
  }

  /** the noun with "a" or "an" before it */
  get aNoun(): string {
    return `${/^[aeiou]/i.test(this.noun) ? "an" : "a"} ${this.noun}`;
  }

  /**
   * Its name as the board's outline shows it, by its type (reading/outline.ts):
   * a model node or an image by its file only, a note by its text's first line
   * only, a group or a node of another type by its file or else its text's first
   * line (the board's graph name), an arrow by its label. A key the outline does
   * not show for the type (a note's file, a model node's text) names nothing: no
   * line shows it, no reference finds it.
   */
  get name(): string | undefined {
    if (isEdgeAttrs(this.#attrs)) return ElementWords.#filled(this.#attrs.label);
    const file = ElementWords.#filled(this.#attrs.file);
    const line = typeof this.#attrs.text === "string" ? ElementWords.firstLine(this.#attrs.text) : undefined;
    switch (this.#attrs.type) {
      case "model":
      case "image":
        return file;
      case "text":
        return line;
      default:
        return file ?? line;
    }
  }

  /** the first line of a text that is not blank */
  static firstLine(text: string): string | undefined {
    return text.split("\n").find((line) => line.trim() !== "");
  }

  static #filled(value: unknown): string | undefined {
    return typeof value === "string" && value !== "" ? value : undefined;
  }
}
