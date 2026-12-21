/**
 * An engine's operations, checked before anything is read (docs/local-designiq-phase-2.md,
 * 3.4, decision 3 of section 2): one closed zod object per op, the same schema the
 * catalog documents (engine kit K14). A key the op does not take, a value of the
 * wrong kind, a missing one: `usage`, in words built from the issue's path, code
 * and the schema's own keys and values, never zod's message. A key that would
 * place an element by coordinates (x, y, position, size, ...), at the top of an
 * op or inside its `set`, is `usage` too: positions are computed, an op names a
 * neighbour. Pure.
 */
import type { z } from "zod";

import { EngineRefusal } from "../core/contract.ts";
import { cut, joinWords, opAt, WORD_CAP } from "./report.ts";

/** keys that would place an element by numbers: refused wherever an op carries them */
export const COORDINATE_KEYS: readonly string[] = [
  "x",
  "y",
  "position",
  "size",
  "width",
  "height",
  "bounds",
  "waypoints",
  "z",
];

/** an operation of an engine: its verb, its closed schema (`op` included) and its documented line */
export interface OpSpec {
  readonly op: string;
  readonly schema: z.ZodObject;
  /** `kind*(a|b) name* id as ...  free text`: the catalog's line (engine kit K14 holds it to the schema) */
  readonly doc: string;
}

/** an operation as the schema took it */
export interface ParsedOp<T = Record<string, unknown>> {
  readonly index: number;
  readonly verb: string;
  readonly value: T;
}

const KIND_WORDS: Readonly<Record<string, string>> = {
  string: "a string",
  number: "a number",
  boolean: "true or false",
  array: "a list",
  object: "an object",
};

/**
 * A zod issue of an operation, in words: its path, code and the schema's own
 * keys and values, never zod's message
 */
class OpIssue {
  readonly #issue: z.core.$ZodIssue;
  readonly #op: Record<string, unknown>;

  constructor(issue: z.core.$ZodIssue, op: Record<string, unknown>) {
    this.#issue = issue;
    this.#op = op;
  }

  /** a path as words: `set.upstreamRoles[0]` */
  static #pathWords(path: readonly PropertyKey[]): string {
    return path.reduce<string>(
      (out, p) =>
        typeof p === "number" ? `${out}[${p}]` : `${out}${out === "" ? "" : "."}${cut(String(p), WORD_CAP)}`,
      "",
    );
  }

  /** the value at `path` of `value` */
  static #valueAt(value: unknown, path: readonly PropertyKey[]): unknown {
    let at: unknown = value;
    for (const p of path) {
      if (at === null || typeof at !== "object") return undefined;
      at = (at as Record<PropertyKey, unknown>)[p];
    }
    return at;
  }

  /** a schema without its optional wrapper */
  static #unwrapped(schema: unknown): unknown {
    let s = schema as { unwrap?: () => unknown; def?: { type?: string } } | undefined;
    while (s?.def?.type === "optional" && typeof s.unwrap === "function") s = s.unwrap() as typeof s;
    return s;
  }

  /** the keys the object schema at `path` of `schema` takes */
  static #keysAt(schema: z.ZodObject, path: readonly PropertyKey[]): string[] {
    let at: unknown = schema;
    for (const p of path) {
      const shape = (OpIssue.#unwrapped(at) as { shape?: Record<string, unknown> } | undefined)?.shape;
      if (shape === undefined || typeof p !== "string") return [];
      at = shape[p];
    }
    const shape = (OpIssue.#unwrapped(at) as { shape?: Record<string, unknown> } | undefined)?.shape;
    return shape ? Object.keys(shape).filter((k) => k !== "op") : [];
  }

  /** the issue in words: path, code and the schema's own keys and values, never its message */
  words(spec: OpSpec, formats: Readonly<Record<string, string>>): string {
    const issue = this.#issue;
    const op = this.#op;
    const path = issue.path;
    const where = OpIssue.#pathWords(path);
    switch (issue.code) {
      case "unrecognized_keys": {
        const keys = issue.keys.map((k) => cut(k, WORD_CAP)).join(", ");
        const takes = OpIssue.#keysAt(spec.schema, path).join(", ");
        return where === ""
          ? `no key ${keys}; ${spec.op} takes ${takes}`
          : `${where} has no key ${keys}; it takes ${takes}`;
      }
      case "invalid_type":
        if (OpIssue.#valueAt(op, path) === undefined) return `${where} is required`;
        return `${where} is ${KIND_WORDS[issue.expected] ?? `of type ${issue.expected}`}`;
      case "invalid_value":
        return `${where} is one of ${issue.values.map((v) => String(v)).join(", ")}`;
      case "invalid_format": {
        const key = path.findLast((p) => typeof p === "string");
        const format = typeof key === "string" && Object.hasOwn(formats, key) ? formats[key] : undefined;
        return `${where} is ${format ?? "not in the form it takes"}`;
      }
      case "too_small":
        if (issue.origin === "string") return `${where} is not empty`;
        if (issue.origin === "array") {
          return issue.exact ? `${where} names exactly ${issue.minimum}` : `${where} names at least ${issue.minimum}`;
        }
        return `${where} is too small`;
      case "too_big":
        if (issue.origin === "array") {
          return issue.exact ? `${where} names exactly ${issue.maximum}` : `${where} names at most ${issue.maximum}`;
        }
        return `${where} is too long`;
      default:
        return `${where === "" ? "the operation" : where} is not valid here`;
    }
  }
}

/**
 * What an engine's operations may be: the `specs` of its ops, its `placement`
 * (the notation's neighbour words, which a coordinate's refusal offers instead)
 * and its `formats` (what a value of a format must look like, by its key:
 * "fill": "a hex colour")
 */
export interface OpGrammar {
  readonly specs: readonly OpSpec[];
  readonly placement: readonly string[];
  readonly formats?: Readonly<Record<string, string>>;
}

/**
 * The check of one operation of a batch against an engine's grammar; a refusal
 * names `operations`, the host's tool that lists the ops
 */
class OpReader {
  readonly #specs: readonly OpSpec[];
  readonly #placement: readonly string[];
  readonly #formats: Readonly<Record<string, string>>;
  readonly #operations: string;

  constructor(grammar: OpGrammar, operations: string) {
    this.#specs = grammar.specs;
    this.#placement = grammar.placement;
    this.#formats = grammar.formats ?? {};
    this.#operations = operations;
  }

  static #isObject(v: unknown): v is Record<string, unknown> {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }

  /** a key of `op` or of its `set` that places by numbers */
  static #coordinateKey(op: Record<string, unknown>): string | undefined {
    const keys = [...Object.keys(op), ...(OpReader.#isObject(op.set) ? Object.keys(op.set) : [])];
    return keys.find((k) => COORDINATE_KEYS.includes(k));
  }

  /** operation `index` of the batch as its spec takes it, or its `usage` refusal */
  read(raw: unknown, index: number): ParsedOp {
    const specs = this.#specs;
    const operations = this.#operations;
    if (!OpReader.#isObject(raw) || typeof raw.op !== "string") {
      throw new EngineRefusal(
        "usage",
        `op ${index}: an operation is an object whose "op" names it (${operations} lists them)`,
        "usage",
        { op: index },
      );
    }
    const verb = raw.op;
    const spec = specs.find((s) => s.op === verb);
    if (spec === undefined) {
      throw new EngineRefusal(
        "usage",
        `${opAt(index, verb)}: no such operation; the operations are ${joinWords(specs.map((s) => s.op))} ` +
          `(${operations} lists their keys)`,
        "usage",
        { op: index },
      );
    }
    if (OpReader.#coordinateKey(raw) !== undefined) {
      throw new EngineRefusal(
        "usage",
        `${opAt(index, verb)}: positions are computed; name a neighbour (${joinWords(this.#placement, "or")}) instead`,
        "usage",
        { op: index },
      );
    }
    const parsed = spec.schema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      throw new EngineRefusal(
        "usage",
        `${opAt(index, verb)}: ${new OpIssue(issue, raw).words(spec, this.#formats)}`,
        "usage",
        { op: index },
      );
    }
    return { index, verb, value: parsed.data as Record<string, unknown> };
  }
}

/**
 * Every operation of a batch checked against its spec in the engine's
 * `grammar`, in order: the first that fails is refused `usage` with its index.
 * `operations`: the host's tool that lists the ops.
 */
export function parseOps(ops: readonly unknown[], grammar: OpGrammar, operations: string): ParsedOp[] {
  const reader = new OpReader(grammar, operations);
  return ops.map((raw, index) => reader.read(raw, index));
}
