/**
 * A Value Chain's text in and out, with the schema model the canvas reads and
 * writes it with (@miragon/value-chain-schema-model, pinned with the renderer's):
 * parseDocumentJSON as the canvas opens a file (keys the model does not know stay
 * on the document, its elements and its connections) and serializeDocument, the
 * canonical text every write is. A text the schema model refuses is `parse`,
 * without its message: the schema model's and JSON.parse's messages quote the
 * file (the hard rule of ADR 0010); a text the engine wrote and the schema model
 * refuses is the engine's bug.
 *
 * And the chain the layouter works on (`chainOf`): every element a shape with
 * its connections, every connection a route between two shapes, at the
 * positions the written file will hold (the serializer's three decimals), so
 * that a route is computed from what the canvas will read.
 */
import {
  type ChainConnection,
  COORDINATE_LIMIT,
  type DiagramElement,
  documentIssues,
  parseDocumentJSON,
  serializeDocument,
  type ValueChainDocument,
} from "@miragon/value-chain-schema-model";

import { EngineRefusal, type ToolWords } from "../core/contract.ts";
import type { Point } from "../kit/manhattan.ts";
import { cut, opAt } from "../kit/report.ts";
import type { VcRoute, VcShape } from "./layout.ts";

/** the value chain a text holds, or the parse refusal, which points to the host's `words.validate` */
export function readChain(text: string, words: ToolWords): ValueChainDocument {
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

/** the canonical text of a value chain */
export const writeChain = (doc: ValueChainDocument): string => serializeDocument(doc);

/**
 * The canonical text of a value chain the engine changed, read back as the canvas
 * reads it: a text the schema model refuses is an engine bug (a position past the
 * format's limit, say), refused `unexpected-change` whatever lint says, never
 * saved for the canvas and the engine itself to fail on later.
 */
export function writeChanged(doc: ValueChainDocument): string {
  const text = serializeDocument(doc);
  try {
    parseDocumentJSON(text);
  } catch {
    throw new EngineRefusal(
      "unexpected-change",
      "the engine wrote a Value Chain text the modeler would refuse; nothing was written",
      "internal",
    );
  }
  return text;
}

/** the op that made an element or a connection of a batch's output, where one did */
export type Culprit = (id: string) => { readonly op: number; readonly verb: string } | undefined;

/** the id of the first element or connection the schema model finds at fault in `raw`, if it names one */
function faultAt(raw: unknown): string | undefined {
  const lists = raw as { elements?: { id?: unknown }[]; connections?: { id?: unknown }[] };
  for (const issue of documentIssues(raw)) {
    const [list, index] = issue.path;
    if (typeof index !== "number") continue;
    const item =
      list === "elements" ? lists.elements?.[index] : list === "connections" ? lists.connections?.[index] : undefined;
    if (typeof item?.id === "string") return item.id;
  }
  return undefined;
}

/**
 * The canonical text of a value chain a batch of operations changed, read back as
 * the canvas reads it (writeChanged for a batch). The operations hold the rules
 * (connectionAllowed, no self connection, ids free and not reserved) before they
 * change anything, so a text the schema model refuses is a rule they missed: its
 * finding names the element or connection at fault, and where an op made that
 * one (`culprit`), the refusal is that op's `not-allowed`, in the engine's words
 * (the schema model's message quotes the file); else it is an engine bug,
 * `unexpected-change`. Never saved for the canvas to fail on later.
 */
export function writeChecked(doc: ValueChainDocument, culprit: Culprit): string {
  const text = serializeDocument(doc);
  try {
    parseDocumentJSON(text);
    return text;
  } catch {
    // named below, in the engine's own words
  }
  let at: string | undefined;
  try {
    at = faultAt(JSON.parse(text));
  } catch {
    at = undefined;
  }
  const cause = at === undefined ? undefined : culprit(at);
  if (at !== undefined && cause !== undefined) {
    throw new EngineRefusal(
      "not-allowed",
      `${opAt(cause.op, cause.verb)}: the value chain it writes breaks the format's rules at ${cut(at)}; nothing was changed`,
      "model",
      { op: cause.op, ids: [cut(at)] },
    );
  }
  throw new EngineRefusal(
    "unexpected-change",
    "the engine wrote a Value Chain text the modeler would refuse; nothing was written",
    "internal",
  );
}

/** whether `n` is a coordinate the schema model reads: finite, within plus or minus its limit */
const coordinate = (n: number): boolean => Number.isFinite(n) && Math.abs(n) <= COORDINATE_LIMIT;

/**
 * The canonical text of a value chain a layout changed (`writeChanged` for a
 * layout): a layout writes an element's position and a connection's route, and
 * nothing else (docOf), into a document the schema model read; so the read-back
 * holds those to the schema model's own rules for them (a coordinate finite and
 * within its limit, a route of two points or more, at the serializer's three
 * decimals) instead of reading the whole text again. One they refuse is an
 * engine bug, refused `unexpected-change` as writeChanged refuses it.
 */
export function writeLaidOut(chain: Chain): string {
  const positions = [...chain.shapes.values()].every(
    (s) => coordinate(threeDecimals(s.x)) && coordinate(threeDecimals(s.y)),
  );
  const routes = chain.routes.every(
    (r) =>
      r.waypoints.length >= 2 &&
      r.waypoints.every((p) => coordinate(threeDecimals(p.x)) && coordinate(threeDecimals(p.y))),
  );
  if (!positions || !routes) {
    throw new EngineRefusal(
      "unexpected-change",
      "the engine wrote a Value Chain text the modeler would refuse; nothing was written",
      "internal",
    );
  }
  return serializeDocument(docOf(chain));
}

/** a value as the format writes it: three decimals (the schema model's serializer) */
export const threeDecimals = (n: number): number => Math.round(n * 1000) / 1000;

/** the serializer's order of ids */
export const byId = (a: { readonly id: string }, b: { readonly id: string }): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** a value chain as the layouter works on it */
export interface Chain {
  readonly doc: ValueChainDocument;
  /** every element by id, at the position and size the file will hold */
  readonly shapes: ReadonlyMap<string, VcShape>;
  /** every connection in the serializer's order, the order the canvas imports them in */
  readonly routes: readonly VcRoute[];
}

const pointOf = (p: Point): Point => ({ x: threeDecimals(p.x), y: threeDecimals(p.y) });

/** the chain of a document: shapes and routes, each connection on its two shapes */
export function chainOf(doc: ValueChainDocument): Chain {
  const shapes = new Map<string, VcShape>();
  for (const e of doc.elements) {
    shapes.set(e.id, {
      id: e.id,
      type: e.elementType,
      x: threeDecimals(e.bounds.x),
      y: threeDecimals(e.bounds.y),
      width: threeDecimals(e.bounds.width),
      height: threeDecimals(e.bounds.height),
      outgoing: [],
      incoming: [],
    });
  }
  const routes: VcRoute[] = [];
  for (const c of [...doc.connections].sort(byId)) {
    // the schema model resolves every end: a document whose end it misses does not read
    const source = shapes.get(c.source)!;
    const target = shapes.get(c.target)!;
    const route: VcRoute = { id: c.id, type: c.connectionType, source, target, waypoints: c.waypoints.map(pointOf) };
    source.outgoing.push(route);
    target.incoming.push(route);
    routes.push(route);
  }
  return { doc, shapes, routes };
}

/** the document with the chain's positions and routes, every other key as it was */
export function docOf(chain: Chain): ValueChainDocument {
  const routes = new Map(chain.routes.map((r) => [r.id, r]));
  return {
    ...chain.doc,
    elements: chain.doc.elements.map((e): DiagramElement => {
      const s = chain.shapes.get(e.id)!;
      return { ...e, bounds: { x: s.x, y: s.y, width: s.width, height: s.height } };
    }),
    connections: chain.doc.connections.map((c): ChainConnection => ({
      ...c,
      waypoints: routes.get(c.id)!.waypoints.map((p) => ({ x: p.x, y: p.y })),
    })),
  };
}
