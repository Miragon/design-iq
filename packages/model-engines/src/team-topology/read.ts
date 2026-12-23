/**
 * A Team Topology's text in and out, with the schema model the canvas reads and
 * writes it with (@miragon/team-topologies-schema-model, pinned with the
 * renderer's): Topology.parse as the canvas opens a file (a version 1 or 2 file
 * migrated to version 3, keys the model does not know kept on the document and
 * its elements) and Topology.text, the canonical text every write is. A text the schema model refuses is `parse`, without the parser's
 * message: it quotes the file (the hard rule of ADR 0010). A version 1 file whose
 * migration drops interactions (those without geometry, the old edges) is
 * `would-drop`: a write would lose them without a word. A topology with an
 * element outside the engine's bounds (arrange.ts BOUND; the schema model takes
 * any finite coordinate) is `no-room`: the engine places nothing there and
 * changes nothing in it. A text the engine wrote and the schema model refuses is
 * the engine's bug.
 */
import { Topology, type TtDocument as TopologyDocument } from "@miragon/team-topologies-schema-model";

import { EngineRefusal, type ToolWords } from "../core/contract.ts";
import { cut } from "../kit/report.ts";
import { outside } from "./arrange.ts";
import type { TtDocument } from "./draft.ts";

/** the version the schema model writes (DOCUMENT_VERSION) */
export const WRITTEN_VERSION = 3;

/** the version whose interactions without geometry the migration drops (the schema model's EDGE_INTERACTIONS_VERSION) */
const EDGE_INTERACTIONS_VERSION = 1;

/** a topology as the engine reads it: the document, the batch's own to change, and the version its file named */
export interface ReadTopology {
  readonly doc: TtDocument;
  readonly version: unknown;
}

const parseRefusal = (words: ToolWords): EngineRefusal =>
  new EngineRefusal(
    "parse",
    `the file does not read as a Team Topology (${words.validate} names the problem); nothing was changed`,
    "model",
  );

const placed = (v: unknown): boolean => v !== null && typeof v === "object" && "position" in v && "size" in v;

/** `no-room` for `id`, an element outside the engine's bounds: `what` would put it there, or the file has it there */
export const outsideRefusal = (id: string, what?: string): EngineRefusal =>
  new EngineRefusal(
    "no-room",
    what === undefined
      ? `${cut(id)} lies outside the area the engine works in, so it changes nothing in this topology; ` +
          "a person moves it in nearer the other elements in the Team Topology modeler, then this again"
      : `${what} would put ${cut(id)} outside the area the engine works in; nothing was changed`,
    "model",
    { ids: [cut(id)] },
  );

/** the topology a text holds, or the parse refusal (pointing to the host's `words.validate`), would-drop or no-room */
export function readTopology(text: string, words: ToolWords): ReadTopology {
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    throw parseRefusal(words);
  }
  const version = raw !== null && typeof raw === "object" ? (raw as { version?: unknown }).version : undefined;
  const interactions = raw !== null && typeof raw === "object" ? (raw as { interactions?: unknown }).interactions : [];
  if (version === EDGE_INTERACTIONS_VERSION && Array.isArray(interactions)) {
    const dropped = interactions.filter((i) => !placed(i)).length;
    if (dropped > 0) {
      throw new EngineRefusal(
        "would-drop",
        `the file is a version 1 Team Topology with ${dropped === 1 ? "1 interaction" : `${dropped} interactions`} ` +
          "drawn as a line between two teams; a write would drop them, so nothing was changed. A person opens " +
          "and saves it once in the Team Topology modeler, which places each as a shape",
        "model",
      );
    }
  }
  let doc: TtDocument;
  try {
    doc = Topology.parse(text).document as TtDocument;
  } catch {
    throw parseRefusal(words);
  }
  const far = outside(doc);
  if (far !== undefined) throw outsideRefusal(far);
  return { doc, version };
}

/** the canonical text of a topology */
export const writeTopology = (doc: TopologyDocument): string => Topology.of(doc).text();

/**
 * The canonical text of a topology the engine changed, read back as the canvas
 * reads it: a text the schema model refuses is an engine bug, refused
 * `unexpected-change` whatever lint says, never saved for the canvas and the
 * engine itself to fail on later. A text that is `read` (the text the engine
 * read, which the schema model has just read) is not read again.
 */
export function writeChanged(doc: TopologyDocument, read?: string): string {
  const text = Topology.of(doc).text();
  if (text === read) return text;
  let readable: boolean;
  try {
    Topology.parse(text);
    readable = true;
  } catch {
    readable = false;
  }
  if (!readable) {
    throw new EngineRefusal(
      "unexpected-change",
      "the engine wrote a Team Topology text the modeler would refuse; nothing was written",
      "internal",
    );
  }
  return text;
}

/** the versions the schema model migrates from, the only ones a note names: any other value is the file's, unnamed */
const KNOWN_VERSIONS: ReadonlySet<unknown> = new Set([1, 2]);

/** the note of a write that moves a file to the version the schema model writes; undefined when it has it */
export function versionNote(version: unknown): string | undefined {
  if (version === WRITTEN_VERSION) return undefined;
  const was = KNOWN_VERSIONS.has(version) ? `of version ${String(version)}` : "without a version the modeler writes";
  return `the file was a Team Topology ${was}; this write makes it version ${WRITTEN_VERSION}, as the modeler does`;
}
