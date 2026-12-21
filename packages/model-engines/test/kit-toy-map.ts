/**
 * The toy's Context Map as text (kit-toy.ts): its document, its canonical
 * serializer and reader, the maps its subject builds and what its subject and its
 * reading take of a map.
 */
import { EngineRefusal } from "../src/core/contract.ts";
import { KIT_MAX_DOC_BYTES } from "./engine-level.ts";
import type { Box } from "./kit-conformance.ts";

export interface Context {
  id: string;
  label: string;
  position: { x: number; y: number; [key: string]: unknown };
  size: { width: number; height: number };
  subdomainType?: string;
  [key: string]: unknown;
}
interface Relationship {
  id: string;
  from: string;
  to: string;
  [key: string]: unknown;
}
export interface CmDoc {
  version: number;
  title: string;
  contexts: Context[];
  relationships: Relationship[];
  [key: string]: unknown;
}

export const WIDTH = 200;
export const HEIGHT = 110;

/**
 * A toy map's text and what the toy reads of it: its boxes, its first context and
 * its graph's signatures; the reader, the serializer and the maps the toy's
 * subject builds stand beside it
 */
export class ToyMapText {
  readonly #text: string;

  constructor(text: string) {
    this.#text = text;
  }

  /** the toy's canonical text: two-space JSON with a final newline; a position keeps x and y only */
  static serialize(doc: CmDoc): string {
    const contexts = doc.contexts.map((c) => ({ ...c, position: { x: c.position.x, y: c.position.y } }));
    return `${JSON.stringify({ ...doc, contexts }, null, 2)}\n`;
  }

  /** the toy's reader; `leak`: a bug that forwards the parser's message, which quotes the file */
  static parse(text: string, leak = false): CmDoc {
    let doc: unknown;
    try {
      doc = JSON.parse(text);
    } catch (e) {
      const parser = leak ? `: ${(e as Error).message}` : "";
      throw new EngineRefusal(
        "parse",
        `the map does not read as a Context Map (validate names the line)${parser}`,
        "model",
      );
    }
    const d = doc as Partial<CmDoc> | null;
    if (d === null || typeof d !== "object" || !Array.isArray(d.contexts) || !Array.isArray(d.relationships)) {
      throw new EngineRefusal("parse", "the map does not read as a Context Map (validate names the line)", "model");
    }
    return d as CmDoc;
  }

  static context(id: string, label: string, x: number, extra: Record<string, unknown> = {}): Context {
    return {
      id,
      label,
      position: { x, y: 40 },
      size: { width: WIDTH, height: HEIGHT },
      subdomainType: "core",
      ...extra,
    };
  }

  static map(contexts: Context[], extra: Record<string, unknown> = {}): string {
    return ToyMapText.serialize({ version: 1, title: "Kit", contexts, relationships: [], ...extra });
  }

  /** a map of contexts in a grid, about 95 % of the size cap */
  static large(): string {
    const at = (i: number): Context => {
      const id = String(i).padStart(8, "0");
      return {
        ...ToyMapText.context(`ctx_${id}`, `Context ${id}`, 0),
        position: { x: (i % 100) * 250, y: Math.floor(i / 100) * 150 },
      };
    };
    const bytes = (contexts: Context[]): number => Buffer.byteLength(ToyMapText.map(contexts), "utf8");
    const unit = bytes([at(0), at(1)]) - bytes([at(0)]);
    const n = Math.floor((KIT_MAX_DOC_BYTES * 0.95 - bytes([])) / unit);
    return ToyMapText.map(Array.from({ length: n }, (_, i) => at(i)));
  }

  boxes(): Box[] {
    return ToyMapText.parse(this.#text).contexts.map((c) => ({
      id: c.id,
      layer: "context",
      x: c.position.x,
      y: c.position.y,
      width: c.size.width,
      height: c.size.height,
    }));
  }

  firstContext(): Context | undefined {
    return ToyMapText.parse(this.#text).contexts[0];
  }

  /**
   * A context's and a relationship's identity in the toy's graph, by id: what a
   * host's reading compares of it, a context's kind and name, a relationship's
   * pattern, ends and label
   */
  signatures(): Map<string, string> {
    const doc = ToyMapText.parse(this.#text);
    return new Map([
      ...doc.contexts.map((c): [string, string] => [
        c.id,
        JSON.stringify(["context", c.subdomainType ?? null, c.label]),
      ]),
      ...doc.relationships.map((r): [string, string] => [
        r.id,
        JSON.stringify(["relationship", r.pattern ?? null, r.from, r.to, r.label ?? null]),
      ]),
    ]);
  }
}
