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

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** a path as words: `set.upstreamRoles[0]` */
const pathWords = (path: readonly PropertyKey[]): string =>
  path.reduce<string>(
    (out, p) => (typeof p === "number" ? `${out}[${p}]` : `${out}${out === "" ? "" : "."}${cut(String(p), WORD_CAP)}`),
    "",
  );

/** the value at `path` of `value` */
function valueAt(value: unknown, path: readonly PropertyKey[]): unknown {
  let at: unknown = value;
  for (const p of path) {
    if (at === null || typeof at !== "object") return undefined;
    at = (at as Record<PropertyKey, unknown>)[p];
  }
  return at;
}

/** a schema without its optional wrapper */
function unwrapped(schema: unknown): unknown {
  let s = schema as { unwrap?: () => unknown; def?: { type?: string } } | undefined;
  while (s?.def?.type === "optional" && typeof s.unwrap === "function") s = s.unwrap() as typeof s;
  return s;
}

/** the keys the object schema at `path` of `schema` takes */
function keysAt(schema: z.ZodObject, path: readonly PropertyKey[]): string[] {
  let at: unknown = schema;
  for (const p of path) {
    const shape = (unwrapped(at) as { shape?: Record<string, unknown> } | undefined)?.shape;
    if (shape === undefined || typeof p !== "string") return [];
    at = shape[p];
  }
  const shape = (unwrapped(at) as { shape?: Record<string, unknown> } | undefined)?.shape;
  return shape ? Object.keys(shape).filter((k) => k !== "op") : [];
}

const KIND_WORDS: Readonly<Record<string, string>> = {
  string: "a string",
  number: "a number",
  boolean: "true or false",
  array: "a list",
  object: "an object",
};

/** a zod issue in words: path, code and the schema's own keys and values, never its message */
function issueWords(
  issue: z.core.$ZodIssue,
  op: Record<string, unknown>,
  spec: OpSpec,
  formats: Readonly<Record<string, string>>,
): string {
  const path = issue.path;
  const where = pathWords(path);
  switch (issue.code) {
    case "unrecognized_keys": {
      const keys = issue.keys.map((k) => cut(k, WORD_CAP)).join(", ");
      const takes = keysAt(spec.schema, path).join(", ");
      return where === ""
        ? `no key ${keys}; ${spec.op} takes ${takes}`
        : `${where} has no key ${keys}; it takes ${takes}`;
    }
    case "invalid_type":
      if (valueAt(op, path) === undefined) return `${where} is required`;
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

/** a key of `op` or of its `set` that places by numbers */
function coordinateKey(op: Record<string, unknown>): string | undefined {
  const keys = [...Object.keys(op), ...(isObject(op.set) ? Object.keys(op.set) : [])];
  return keys.find((k) => COORDINATE_KEYS.includes(k));
}

/**
 * Every operation of a batch checked against its spec, in order: the first that
 * fails is refused `usage` with its index. `placement`: the notation's neighbour
 * words, which a coordinate's refusal offers instead; `operations`: the host's
 * tool that lists the ops; `formats`: what a value of a format must look like,
 * by its key ("fill": "a hex colour").
 */
export function parseOps(
  ops: readonly unknown[],
  specs: readonly OpSpec[],
  placement: readonly string[],
  operations: string,
  formats: Readonly<Record<string, string>> = {},
): ParsedOp[] {
  return ops.map((raw, index) => {
    if (!isObject(raw) || typeof raw.op !== "string") {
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
    if (coordinateKey(raw) !== undefined) {
      throw new EngineRefusal(
        "usage",
        `${opAt(index, verb)}: positions are computed; name a neighbour (${joinWords(placement, "or")}) instead`,
        "usage",
        { op: index },
      );
    }
    const parsed = spec.schema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      throw new EngineRefusal("usage", `${opAt(index, verb)}: ${issueWords(issue, raw, spec, formats)}`, "usage", {
        op: index,
      });
    }
    return { index, verb, value: parsed.data as Record<string, unknown> };
  });
}
