/**
 * jsonBytes (json-bytes.ts): the UTF-8 bytes of a value's JSON, and of that JSON
 * as a JSON string's content, counted as JSON.stringify writes them, without
 * building them, and no further than past a limit.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { jsonBytes } from "../json-bytes.ts";

const once = (value: unknown, indent?: number): number => Buffer.byteLength(JSON.stringify(value, null, indent) ?? "");
const twice = (value: unknown, indent?: number): number => {
  const json = JSON.stringify(value, null, indent);
  return json === undefined ? 0 : Buffer.byteLength(JSON.stringify(json)) - 2;
};

/** strings of every kind JSON escapes or writes in more than one byte */
const STRINGS = [
  "",
  "plain",
  'q"uote',
  "back\\slash",
  "\b\f\n\r\t",
  "\u0000\u0001\u001f\u007f\u0080\u009f",
  "ä€  ",
  "😀",
  "\ud800",
  "\udc00",
  "a\ud800b\udc00c",
  "\udc00\ud800",
  "\ud83d",
  "x".repeat(70_000),
  `${"é".repeat(70_000)}"`,
];

test("jsonBytes counts what JSON.stringify writes, once and escaped once more, for every kind of value", () => {
  const date = new Date(0);
  const values: unknown[] = [
    null,
    true,
    false,
    0,
    -0,
    1.5,
    -1e21,
    5e-324,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    ...STRINGS,
    [],
    {},
    [1, "a", null, undefined, () => 1, Symbol("s"), [[]], {}],
    { a: 1, b: undefined, c: () => 1, d: Symbol("s"), e: "x", [Symbol("k")]: 1, 'k"ey': [STRINGS] },
    { only: undefined },
    { date, nested: { toJSON: (key: string) => `key ${key}` } },
    [date, { toJSON: () => undefined }],
    [new Number(3), new String('s"'), new Boolean(false)],
    Object.assign(Object.create({ inherited: 1 }) as object, { own: 2 }),
    new Map([["a", 1]]),
    // a getter, read as JSON reads it
    Object.defineProperty({}, "g", { enumerable: true, get: () => "got" }),
  ];
  for (const value of values) {
    const what = JSON.stringify(value)?.slice(0, 80) ?? String(value);
    assert.equal(jsonBytes(value), once(value), `once: ${what}`);
    assert.equal(jsonBytes(value, { escaped: true }), twice(value), `escaped: ${what}`);
    // pretty-printed, as the Live Host's answers are (ok of @designiq/mcp-kit)
    for (const indent of [2, 4]) {
      assert.equal(jsonBytes(value, { indent }), once(value, indent), `indent ${indent}: ${what}`);
      assert.equal(
        jsonBytes(value, { indent, escaped: true }),
        twice(value, indent),
        `indent ${indent}, escaped: ${what}`,
      );
    }
  }
  // undefined, a function and a symbol alone: JSON.stringify writes nothing
  assert.equal(jsonBytes(undefined), 0);
  assert.equal(
    jsonBytes(() => 1),
    0,
  );
});

test("jsonBytes agrees with JSON.stringify on random values of random strings", () => {
  let seed = 11;
  const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  const units = [0x22, 0x5c, 0x0a, 0x01, 0x41, 0x7f, 0xe9, 0x20ac, 0xd83d, 0xde00, 0xd800, 0xdfff];
  const str = (): string => String.fromCharCode(...Array.from({ length: next(12) }, () => units[next(units.length)]!));
  const value = (depth: number): unknown => {
    const kind = next(depth > 3 ? 4 : 7);
    if (kind === 0) return str();
    if (kind === 1) return next(1000) - 500;
    if (kind === 2) return next(2) === 0;
    if (kind === 3) return next(3) === 0 ? null : undefined;
    if (kind === 4) return Array.from({ length: next(4) }, () => value(depth + 1));
    return Object.fromEntries(Array.from({ length: next(4) }, () => [str(), value(depth + 1)]));
  };
  for (let i = 0; i < 5_000; i++) {
    const v = value(0);
    assert.equal(jsonBytes(v), once(v), JSON.stringify(v));
    assert.equal(jsonBytes(v, { escaped: true }), twice(v), JSON.stringify(v));
    assert.equal(jsonBytes(v, { indent: 2 }), once(v, 2), JSON.stringify(v));
    assert.equal(jsonBytes(v, { indent: 2, escaped: true }), twice(v, 2), JSON.stringify(v));
  }
});

test("jsonBytes stops once past its limit: it reads no more of a value, whatever the value holds", () => {
  // the analysis of issue #576, 6 before its fix: 600 findings whose messages share one id of 1,000,000 letters, a
  // JSON of 600 MB that JSON.stringify could not write; counted to the limit, then left
  const shared = `rule 'Rule_0' is unreachable: the earlier '${"x".repeat(1_000_000)}' matches whenever it does`;
  let read = 0;
  const findings = Array.from({ length: 600 }, () => ({
    get message(): string {
      read++;
      return shared;
    },
  }));
  const limit = 8 * 1024 * 1024;
  const counted = jsonBytes({ findings }, { escaped: true, limit });
  assert.ok(counted > limit, `${counted} bytes`);
  assert.ok(counted < limit + 2 * shared.length, `${counted} bytes: no more than the string that passed the limit`);
  assert.ok(read <= 10, `${read} findings read of 600`);
  // a single long string is left as soon as a chunk of it passes the limit
  assert.ok(jsonBytes("x".repeat(10_000_000), { limit: 100 }) < 100 + 70_000);
});

test("jsonBytes throws where JSON.stringify does: a bigint, a cycle", () => {
  assert.throws(() => jsonBytes({ n: 1n }), TypeError);
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  assert.throws(() => jsonBytes(cycle), TypeError);
  // a value met twice, not inside itself, is no cycle
  const shared = { a: 1 };
  assert.equal(jsonBytes([shared, shared]), once([shared, shared]));
});
