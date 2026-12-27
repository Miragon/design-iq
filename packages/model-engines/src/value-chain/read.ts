/**
 * A Value Chain's text in and out, with the schema model the canvas reads and
 * writes it with (@miragon/value-chain-schema-model, pinned with the renderer's):
 * parseDocumentJSON as the canvas opens a file (keys the model does not know stay
 * on the document, its elements and its connections) and serializeDocument, the
 * canonical text every write is. A text the schema model refuses is `parse`,
 * without its message: the schema model's and JSON.parse's messages quote the
 * file (the hard rule of ADR 0010); a text the engine wrote and the schema model
 * refuses is the engine's bug.
 */
import { type At, cut, EngineRefusal, opAt, type ToolWords } from "@miragon/modeler-operations";
import {
  documentIssues,
  parseDocumentJSON,
  serializeDocument,
  type ValueChainDocument,
} from "@miragon/value-chain-schema-model";

import { FormatNumber } from "./format-number.ts";

/** a value chain as the text of its file */
export class ChainText {
  readonly #doc: ValueChainDocument;
  /** the canonical text, once it was asked for */
  #canonical: string | undefined;

  constructor(doc: ValueChainDocument) {
    this.#doc = doc;
  }

  /** the value chain a text holds, or the parse refusal, which points to the host's `words.validate` */
  static read(text: string, words: ToolWords): ValueChainDocument {
    try {
      return parseDocumentJSON(text);
    } catch {
      throw new EngineRefusal(
        "parse",
        `the file does not read as a Value Chain (${words.validate} names the problem); nothing was changed`,
        "model",
      );
    }
  }

  /** the canonical text */
  canonical(): string {
    this.#canonical ??= serializeDocument(this.#doc);
    return this.#canonical;
  }

  /**
   * The canonical text of a value chain the engine left as it was, which the write
   * alone may have changed (keys sorted, numbers rounded), read back as the canvas
   * reads it: a text the schema model refuses is an engine bug, refused
   * `unexpected-change` whatever lint says, never saved for the canvas and the engine
   * itself to fail on later.
   */
  readBack(): string {
    const text = this.canonical();
    try {
      parseDocumentJSON(text);
    } catch {
      throw ChainText.#unreadable();
    }
    return text;
  }

  /**
   * The canonical text of a value chain a batch of operations changed, read back as
   * the canvas reads it, as `readBack` does. The operations hold the rules
   * (connectionAllowed, no self connection, ids free and not reserved) before they
   * change anything, so a text the schema model refuses is a rule they missed: its
   * finding names the element or connection at fault, and where an op made that
   * one (`maker`), the refusal is that op's `not-allowed`, in the engine's words
   * (the schema model's message quotes the file); else it is an engine bug,
   * `unexpected-change`. Never saved for the canvas to fail on later.
   */
  checked(maker: (id: string) => At | undefined): string {
    const text = this.canonical();
    try {
      parseDocumentJSON(text);
      return text;
    } catch {
      // named below, in the engine's own words
    }
    const id = ChainText.#faultIn(text);
    const at = id === undefined ? undefined : maker(id);
    if (id === undefined || at === undefined) throw ChainText.#unreadable();
    throw new EngineRefusal(
      "not-allowed",
      `${opAt(at.op, at.verb)}: the value chain it writes breaks the format's rules at ${cut(id)}; nothing was changed`,
      "model",
      { op: at.op, ids: [cut(id)] },
    );
  }

  /**
   * The canonical text of a value chain a layout changed: a layout writes an
   * element's position and a connection's route, and nothing else (Chain.toDoc),
   * into a document the schema model read; so those are held to the schema model's
   * own rules for them (a coordinate finite and within its limit, a route of two
   * points or more, at the serializer's three decimals) instead of the whole text
   * being read again. One they refuse is an engine bug, refused `unexpected-change`
   * as `readBack` refuses it.
   */
  laidOut(): string {
    const { elements, connections } = this.#doc;
    const isPlace = (p: { readonly x: number; readonly y: number }): boolean =>
      new FormatNumber(p.x).isCoordinate && new FormatNumber(p.y).isCoordinate;
    if (
      !elements.every((e) => isPlace(e.bounds)) ||
      !connections.every((c) => c.waypoints.length >= 2 && c.waypoints.every(isPlace))
    ) {
      throw ChainText.#unreadable();
    }
    return this.canonical();
  }

  /** the engine bug: a text the canvas would not read */
  static #unreadable(): EngineRefusal {
    return new EngineRefusal(
      "unexpected-change",
      "the engine wrote a Value Chain text the modeler would refuse; nothing was written",
      "internal",
    );
  }

  /** the id of the first element or connection the schema model finds at fault in a text, if it names one */
  static #faultIn(text: string): string | undefined {
    try {
      const raw = JSON.parse(text) as Record<"elements" | "connections", { id?: unknown }[] | undefined>;
      for (const { path } of documentIssues(raw)) {
        const [list, index] = path;
        if (typeof index !== "number" || (list !== "elements" && list !== "connections")) continue;
        const id = raw[list]?.[index]?.id;
        if (typeof id === "string") return id;
      }
    } catch {
      // a text that is no JSON names none
    }
    return undefined;
  }
}
