/**
 * A Team Topology's text in and out, with the schema model the canvas reads and
 * writes it with (@miragon/team-topologies-schema-model, pinned with the
 * renderer's): Topology.parse as the canvas opens a file (a version 1 or 2 file
 * migrated to version 3, keys the model does not know kept on the document and
 * its elements) and Topology.text, the canonical text every write is. A text the
 * schema model refuses is `parse`, without the parser's message: it quotes the
 * file (the hard rule of ADR 0010); a text the engine wrote and the schema model
 * refuses is the engine's bug.
 */
import { canonicalNote, EngineRefusal, isCanonical, type ToolWords } from "@miragon/modeler-operations";
import { Topology, type TtDocument as TopologyDocument } from "@miragon/team-topologies-schema-model";

import { OutOfBounds } from "./bounds.ts";
import type { TtDocument } from "./draft.ts";
import { MODELER } from "./modeler.ts";

/** the version the schema model writes (DOCUMENT_VERSION) */
const WRITTEN_VERSION = 3;

/** the version whose interactions without geometry the migration drops (the schema model's EDGE_INTERACTIONS_VERSION) */
const EDGE_INTERACTIONS_VERSION = 1;

/** the versions the schema model migrates from, the only ones a note names: any other value is the file's, unnamed */
const KNOWN_VERSIONS: ReadonlySet<unknown> = new Set([1, 2]);

/** a topology, the reader's own to change, and the note its first write owes the file, if any */
interface ReadTopology {
  readonly doc: TtDocument;
  readonly notes: readonly string[];
}

/** the text of a file */
export class TopologyText {
  readonly #text: string;

  constructor(text: string) {
    this.#text = text;
  }

  /**
   * The topology the text holds. Refused are a text that does not read (`parse`,
   * which points to the host's `words.validate`), a version 1 file whose migration
   * drops interactions (`would-drop`: a write would lose them without a word) and
   * a topology with an element outside the engine's bounds (`no-room`; the schema
   * model takes any finite coordinate).
   */
  read(words: ToolWords): ReadTopology {
    const raw = this.#parsed(words);
    TopologyText.#checkDropped(raw);
    const doc = this.#topology(words);
    const far = OutOfBounds.first(doc);
    if (far !== undefined) throw far.inTheFile();
    return { doc, notes: this.#notes(raw.version, doc) };
  }

  /**
   * The canonical text of the topology the engine made of the file, read back as
   * the canvas reads it: a text the schema model refuses is an engine bug, refused
   * `unexpected-change` whatever lint says, never saved for the canvas and the
   * engine itself to fail on later. The file's own text was read already.
   */
  rewritten(doc: TopologyDocument): string {
    const text = Topology.of(doc).text();
    if (text === this.#text) return text;
    try {
      Topology.parse(text);
    } catch {
      throw new EngineRefusal(
        "unexpected-change",
        "the engine wrote a Team Topology text the modeler would refuse; nothing was written",
        "internal",
      );
    }
    return text;
  }

  /** the file's version and interactions, whatever they are */
  #parsed(words: ToolWords): { readonly version?: unknown; readonly interactions?: unknown } {
    try {
      const raw = JSON.parse(this.#text) as unknown;
      return raw !== null && typeof raw === "object" ? raw : {};
    } catch {
      throw TopologyText.#unreadable(words);
    }
  }

  #topology(words: ToolWords): TtDocument {
    try {
      return Topology.parse(this.#text).document as TtDocument;
    } catch {
      throw TopologyText.#unreadable(words);
    }
  }

  static #unreadable(words: ToolWords): EngineRefusal {
    return new EngineRefusal(
      "parse",
      `the file does not read as a Team Topology (${words.validate} names the problem); nothing was changed`,
      "model",
    );
  }

  static #checkDropped({
    version,
    interactions,
  }: {
    readonly version?: unknown;
    readonly interactions?: unknown;
  }): void {
    if (version !== EDGE_INTERACTIONS_VERSION || !Array.isArray(interactions)) return;
    const isPlaced = (i: unknown): boolean => i !== null && typeof i === "object" && "position" in i && "size" in i;
    const dropped = interactions.filter((i) => !isPlaced(i)).length;
    if (dropped === 0) return;
    throw new EngineRefusal(
      "would-drop",
      `the file is a version 1 Team Topology with ${dropped === 1 ? "1 interaction" : `${dropped} interactions`} ` +
        "drawn as a line between two teams; a write would drop them, so nothing was changed. A person opens " +
        `and saves it once in ${MODELER}, which places each as a shape`,
      "model",
    );
  }

  /** a write moves the file to the version the schema model writes, else to the canonical form where it is not in it */
  #notes(version: unknown, doc: TopologyDocument): string[] {
    if (version === WRITTEN_VERSION) {
      return isCanonical(this.#text, Topology.of(doc).text()) ? [] : [canonicalNote("Team Topology")];
    }
    const was = KNOWN_VERSIONS.has(version) ? `of version ${String(version)}` : "without a version the modeler writes";
    return [`the file was a Team Topology ${was}; this write makes it version ${WRITTEN_VERSION}, as the modeler does`];
  }
}
