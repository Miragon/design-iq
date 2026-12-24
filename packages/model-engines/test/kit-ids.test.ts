/**
 * The kit's kebabOf (@miragon/modeler-operations, its kit/ids.ts), the slug
 * every new id of a name is made of, is a copy of @designiq/notations'
 * processIdFromName, the rule a model's file stem is made by: the kit, which
 * Miragon/modeler-suite publishes, imports nothing of designIQ (ADR 0011). Two
 * copies of one rule in two repositories drift apart without a sound, so these
 * tests hold the published kit's to designIQ's on a broad sample (names of
 * every kind, every character of the Basic Multilingual Plane alone and inside
 * a name, and seeded random names) for as long as both exist.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { processIdFromName } from "@designiq/notations";
import { kebabOf, slugOf } from "@miragon/modeler-operations";

/** names of every kind: ASCII, umlauts, digits, leading digits, punctuation, empty, very long, other scripts */
const NAMES: readonly string[] = [
  // ASCII
  "Order to Cash",
  "  Order   to   Cash  ",
  "order-to-cash",
  "UPPER lower MiXeD",
  "a",
  "Z",
  // umlauts, accents, ß
  "Auftragsprüfung",
  "Größe der Bestellung",
  "ÄÖÜ äöü",
  "Straße",
  "STRASSE",
  "ẞ capital sharp s",
  "Café Réservation",
  "naïve façade",
  "Ångström",
  "Œuvre æsir Ø ø Ł ł",
  "İstanbul ıi",
  "é ä combining marks",
  // digits, leading digits
  "2nd Level (Support)!",
  "1st step",
  "42",
  "0",
  "007 Agent",
  "v1.2.3",
  "2026-12-17",
  "3.14159",
  // punctuation and white space
  "a__b..c",
  "---",
  "!!!",
  "Hello, World!",
  "C# / .NET",
  "a\tb\nc\r\nd",
  "a b c",
  "x​y",
  "$alias",
  "-leading and trailing-",
  'quote\'s "double" `back`',
  "\u0000\u0001\u001f",
  // empty and blank
  "",
  " ",
  "\t\n",
  // very long
  "Order to Cash ".repeat(10_000),
  "a".repeat(100_000),
  "é".repeat(20_000),
  "-".repeat(50_000) + "x" + "-".repeat(50_000),
  // other scripts and compatibility forms
  "日本語のプロセス",
  "Ελληνικά",
  "Русский текст",
  "عربي",
  "עברית",
  "हिन्दी",
  "😀 smile 🚀",
  "ﬁnance ﬂow",
  "Ｏｒｄｅｒ fullwidth",
  "①②③ ⅫⅣ",
  "x² y³ ½",
  "ǅ ǆ digraphs",
  "™ ℠ ℃",
  "\ud800 lone surrogate \udc00",
  "\u{1d400}\u{1d401} mathematical bold",
];

const differs = (name: string): boolean => kebabOf(name) !== processIdFromName(name);

/** a name as a failure shows it: short, and every character visible */
const shown = (name: string): string => JSON.stringify(name.length > 40 ? `${name.slice(0, 40)}...` : name);

test("kebabOf answers as processIdFromName on names of every kind", () => {
  for (const name of NAMES) assert.equal(kebabOf(name), processIdFromName(name), shown(name));
});

test("kebabOf answers as processIdFromName on every character of the Basic Multilingual Plane, alone and in a name", () => {
  const apart: string[] = [];
  for (let code = 0; code <= 0xffff; code++) {
    const c = String.fromCharCode(code);
    for (const name of [c, `Order ${c}to Cash`, `${c}${c}x${c}`]) if (differs(name)) apart.push(shown(name));
  }
  assert.deepEqual(apart, []);
});

test("kebabOf answers as processIdFromName on seeded random names", () => {
  // mulberry32: the same names on every run, so a failure repeats
  let seed = 0x5eed;
  const random = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // where names draw their characters from: ASCII, Latin with accents, combining marks, other scripts, astral
  const ranges: readonly (readonly [number, number])[] = [
    [0x20, 0x7e],
    [0x20, 0x7e],
    [0xc0, 0x24f],
    [0x300, 0x36f],
    [0x370, 0x52f],
    [0x1e00, 0x1eff],
    [0x2000, 0x2bff],
    [0x3040, 0x30ff],
    [0xfb00, 0xfb4f],
    [0xff00, 0xffef],
    [0x1f300, 0x1faff],
  ];
  const apart: string[] = [];
  for (let i = 0; i < 20_000; i++) {
    let name = "";
    const length = Math.floor(random() * 32);
    for (let j = 0; j < length; j++) {
      const [from, to] = ranges[Math.floor(random() * ranges.length)]!;
      name += String.fromCodePoint(from + Math.floor(random() * (to - from + 1)));
    }
    if (differs(name)) apart.push(shown(name));
  }
  assert.deepEqual(apart, []);
});

test("kebabOf: lower-case Latin words and digits between single dashes, accents and ß spelled out", () => {
  assert.equal(kebabOf("Order to Cash"), "order-to-cash");
  assert.equal(kebabOf("  Straße   Café!  "), "strasse-cafe");
  assert.equal(kebabOf("2nd Level (Support)"), "2nd-level-support");
  assert.equal(kebabOf("日本語"), "", "a name without a Latin letter or digit has no slug");
  assert.equal(slugOf("Order to Cash"), "order_to_cash", "slugOf: kebabOf with `_` between the words");
  assert.equal(slugOf("Order to Cash", "-"), kebabOf("Order to Cash"));
});
