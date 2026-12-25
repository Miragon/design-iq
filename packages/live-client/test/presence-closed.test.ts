/**
 * The closed presence shape (#608): what the web draws and what the VS Code
 * extension hands to other extensions. A peer arrives with nothing it chose
 * beyond the known fields, its name and colour safe to print, its canvas
 * capped; an outgoing canvas is capped at its source, since the Live Host
 * refuses an awareness message over its cap and the document then closes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { FALLBACK_PRESENCE_COLOR, PRESENCE_MAX_CANVAS_BYTES, PRESENCE_MAX_SELECTION } from "@designiq/contracts/live";

import { normalizeCanvas, safePresenceColor, safePresenceLabel, sanitizePeer } from "../src/presence.ts";

const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

test("safePresenceColor: hex colours as given, anything else the CI neutral", () => {
  for (const hex of ["#fff", "#ffff", "#92610A", "#92610aff"]) assert.equal(safePresenceColor(hex), hex);
  for (const bad of ["red", "#ggg", "#12345", "rgb(0,0,0)", "#fff;background:url(x)", 7, null, undefined]) {
    assert.equal(safePresenceColor(bad), FALLBACK_PRESENCE_COLOR, String(bad));
  }
  assert.equal(FALLBACK_PRESENCE_COLOR, "#6b6666");
});

test("safePresenceLabel: control characters, DEL, backslash and quotes removed, trimmed, cut to 24, '?' when empty", () => {
  assert.equal(safePresenceLabel('  Ada\u0000 "Love\\lace"\u007f\n '), "Ada Lovelace");
  assert.equal(safePresenceLabel("x".repeat(40)), "x".repeat(24));
  assert.equal(safePresenceLabel("\u0001\u0002 "), "?");
  assert.equal(safePresenceLabel(""), "?");
  assert.equal(safePresenceLabel(42), "?");
  // 23 units, then an emoji across the cut: no half character stays
  const cut = safePresenceLabel(`${"a".repeat(23)}\u{1F600}b`);
  assert.equal(cut, "a".repeat(23));
});

test("normalizeCanvas: 10,000 ids publish as 50, deduped in first-seen order, non-empty strings only", () => {
  const many = Array.from({ length: 10_000 }, (_, i) => `id_${i}`);
  const out = normalizeCanvas({ selection: many });
  assert.equal(out?.selection.length, PRESENCE_MAX_SELECTION);
  assert.deepEqual(out?.selection.slice(0, 3), ["id_0", "id_1", "id_2"]);
  assert.deepEqual(normalizeCanvas({ selection: ["b", "a", "b", "", 7, null, "a", "c"] })?.selection, ["b", "a", "c"]);
});

test("normalizeCanvas: 50 ids of 256 multibyte characters encode at most 16,000 bytes, the trailing ids dropped", () => {
  const ids = Array.from({ length: 50 }, (_, i) => `${i}`.padEnd(256, "ä"));
  const out = normalizeCanvas({ selection: ids, cursor: { x: 1, y: 2 } });
  assert.ok(out);
  assert.ok(bytes(out) <= PRESENCE_MAX_CANVAS_BYTES, `${bytes(out)} bytes`);
  assert.ok(out.selection.length > 0 && out.selection.length < 50);
  assert.deepEqual(out.selection, ids.slice(0, out.selection.length), "a prefix: the trailing ids go");
  // one more id would not have fit
  const more = { cursor: out.cursor, selection: ids.slice(0, out.selection.length + 1) };
  assert.ok(bytes(more) > PRESENCE_MAX_CANVAS_BYTES);
  // an id that alone exceeds the cap leaves an empty selection, not an oversized one
  assert.deepEqual(normalizeCanvas({ selection: ["x".repeat(20_000)] }), { cursor: null, selection: [] });
});

test("normalizeCanvas: a non-finite cursor is null; malformed input is null; the result shares nothing with the input", () => {
  assert.deepEqual(normalizeCanvas({ selection: [], cursor: { x: NaN, y: 1 } }), { cursor: null, selection: [] });
  assert.deepEqual(normalizeCanvas({ selection: [], cursor: { x: 1, y: Infinity } }), { cursor: null, selection: [] });
  assert.deepEqual(normalizeCanvas({ selection: [], cursor: { x: "1", y: 2 } }), { cursor: null, selection: [] });
  assert.deepEqual(normalizeCanvas({ selection: ["a"] }), { cursor: null, selection: ["a"] });
  for (const bad of [null, undefined, 5, "x", [], {}, { selection: "a" }, { cursor: { x: 1, y: 2 } }]) {
    assert.equal(normalizeCanvas(bad), null, JSON.stringify(bad));
  }
  const hostile = Object.defineProperty({}, "selection", {
    get() {
      throw new Error("boom");
    },
  });
  assert.equal(normalizeCanvas(hostile), null);
  const input = { selection: ["a"], cursor: { x: 1, y: 2 } };
  const out = normalizeCanvas(input);
  assert.notEqual(out?.selection, input.selection);
  assert.notEqual(out?.cursor, input.cursor);
});

test("sanitizePeer: a non-hex colour gets the fallback and no slot; a palette colour its slot, in any case and with an alpha of ff", () => {
  const peer = (color: unknown) => sanitizePeer(1, { user: { name: "Ada", color } })?.user;
  assert.deepEqual(peer("url(x)"), { name: "Ada", color: "#6b6666", colorSlot: null, kind: "human" });
  assert.equal(peer(undefined)?.colorSlot, null);
  assert.equal(peer("#92610A")?.colorSlot, 0);
  assert.equal(peer("#92610A")?.color, "#92610A");
  assert.equal(peer("#92610aff")?.colorSlot, 0);
  assert.equal(peer("#0e7490")?.colorSlot, 1);
  assert.equal(peer("#123456")?.colorSlot, null);
});

test("sanitizePeer: a 40-character name with control characters arrives clean and cut to 24; unknown fields are absent", () => {
  const name = `\u0001Ada\u0002 Lovelace\\"${"y".repeat(24)}`;
  assert.equal(name.length, 40);
  const peer = sanitizePeer(7, {
    user: { name, color: "#0b7a55", avatarUrl: "https://evil.example/x.png", role: "admin", kind: "human" },
    canvas: { cursor: { x: 1, y: 2 }, selection: ["a", 1, "a"], extra: true },
    selection: { anchor: 1 },
    other: "x",
  });
  assert.deepEqual(peer, {
    clientId: 7,
    user: { name: `Ada Lovelace${"y".repeat(12)}`, color: "#0b7a55", colorSlot: 3, kind: "human" },
    canvas: { cursor: { x: 1, y: 2 }, selection: ["a"] },
  });
  assert.equal(peer?.user.name.length, 24);
  assert.deepEqual(Object.keys(peer ?? {}).sort(), ["canvas", "clientId", "user"]);
  assert.deepEqual(Object.keys(peer?.user ?? {}).sort(), ["color", "colorSlot", "kind", "name"]);
});

test("sanitizePeer: a peer without a user is dropped; kind is agent only when the state says so; no canvas is absent", () => {
  assert.equal(sanitizePeer(1, {}), undefined);
  assert.equal(sanitizePeer(1, { canvas: { selection: ["a"] } }), undefined);
  assert.equal(sanitizePeer(1, { user: null }), undefined);
  assert.equal(sanitizePeer(1, { user: "Ada" }), undefined);
  assert.equal(sanitizePeer(1, { user: ["Ada"] }), undefined);
  assert.equal(sanitizePeer(1, null), undefined);
  assert.equal(sanitizePeer(Number.NaN, { user: { name: "Ada", color: "#fff" } }), undefined);
  assert.equal(sanitizePeer(1, { user: { name: "AI · Ada", color: "#fff", kind: "agent" } })?.user.kind, "agent");
  assert.equal(sanitizePeer(1, { user: { name: "Ada", color: "#fff", kind: "robot" } })?.user.kind, "human");
  assert.equal(sanitizePeer(1, { user: {} })?.user.name, "?");
  const bare = sanitizePeer(2, { user: { name: "Ada", color: "#fff" }, canvas: null });
  assert.ok(bare && !("canvas" in bare));
  const malformed = sanitizePeer(2, { user: { name: "Ada", color: "#fff" }, canvas: { selection: "a" } });
  assert.ok(malformed && !("canvas" in malformed));
  // the incoming canvas keeps the outgoing caps
  const loud = sanitizePeer(3, {
    user: { name: "Ada", color: "#fff" },
    canvas: { cursor: { x: NaN, y: 0 }, selection: Array.from({ length: 1000 }, (_, i) => `n${i}`) },
  });
  assert.equal(loud?.canvas?.selection.length, PRESENCE_MAX_SELECTION);
  assert.equal(loud?.canvas?.cursor, null);
});
