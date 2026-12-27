/**
 * The live contract's ONE runtime helper besides the room names: the presence
 * color every client (web, VS Code, the Live Host's agent presence) derives
 * from the same principal must agree — one person, one color everywhere.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  FALLBACK_PRESENCE_COLOR,
  goneReason,
  HISTORY_RENEWED,
  isGoneRefusal,
  isUnreadableRefusal,
  MOVED_NOTICE,
  movedNotice,
  parseMovedNotice,
  parseStoreNotice,
  PRESENCE_COLORS,
  PRESENCE_CURSOR_INTERVAL_MS,
  PRESENCE_MAX_CANVAS_BYTES,
  PRESENCE_MAX_NAME,
  PRESENCE_MAX_SELECTION,
  presenceColor,
  presenceColorSlot,
  REPO_IMAGE_TYPES,
  repoImageRoute,
  repoImageType,
  SESSION_EXPIRED,
  STALE_HISTORY,
  STORE_NOTICE,
  storeNotice,
  UNREADABLE_DOCUMENT,
} from "../src/live.ts";

test("presenceColor: deterministic per principal, always a hex color", () => {
  assert.equal(presenceColor("petra"), presenceColor("petra"));
  assert.match(presenceColor("petra"), /^#[0-9a-f]{6}$/);
  assert.match(presenceColor(""), /^#[0-9a-f]{6}$/);
  // the agent acting for a person is a different participant
  assert.notEqual(presenceColor("agent:petra"), presenceColor("petra"));
});

// `#rrggbb` → linear-light sRGB channels (all this palette holds)
const linear = (hex: string): [number, number, number] => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return [r, g, b];
};
// WCAG 2.x relative luminance / contrast
const luminance = (hex: string): number => {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
// OKLab distance — how far apart two colours LOOK (≈ 0.02 is a just-noticeable step)
const oklab = (hex: string): [number, number, number] => {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const distance = (a: string, b: string): number => {
  const [p, q] = [oklab(a), oklab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

const WHITE = "#ffffff";

test("presence palette: white name labels ≥ 4.5:1, cursors/outlines ≥ 3:1 on the white canvas (#238)", () => {
  for (const color of PRESENCE_COLORS) {
    assert.ok(contrast(WHITE, color) >= 4.5, `white text on ${color}: ${contrast(WHITE, color).toFixed(2)}:1`);
    assert.ok(contrast(color, WHITE) >= 3, `${color} on the white canvas: ${contrast(color, WHITE).toFixed(2)}:1`);
  }
});

test("presence palette: seven distinct people, none in the local selection blue (#238)", () => {
  // the hash takes `% length` — a different length reshuffles every person's color
  assert.equal(PRESENCE_COLORS.length, 7);
  for (const [i, a] of PRESENCE_COLORS.entries()) {
    assert.match(a, /^#[0-9a-f]{6}$/);
    for (const b of PRESENCE_COLORS.slice(i + 1)) {
      assert.ok(distance(a, b) >= 0.1, `${a} vs ${b} too alike: ${distance(a, b).toFixed(3)}`);
    }
    // CI blau (#335DE5) marks the LOCAL selection — a peer must not look like it
    assert.ok(distance(a, "#335de5") >= 0.15, `${a} reads as the local selection blue`);
  }
  // every slot is reachable
  const seen = new Set(Array.from({ length: 500 }, (_, i) => presenceColor(`user-${i}`)));
  assert.equal(seen.size, PRESENCE_COLORS.length);
});

test("presenceColorSlot: a palette colour's slot after lowercasing and dropping an alpha of ff, else null", () => {
  for (const [slot, color] of PRESENCE_COLORS.entries()) {
    assert.equal(presenceColorSlot(color), slot);
    assert.equal(presenceColorSlot(color.toUpperCase()), slot);
    assert.equal(presenceColorSlot(`${color}ff`), slot);
    assert.equal(presenceColorSlot(`${color}FF`), slot);
    assert.equal(presenceColorSlot(`${color}80`), null, "a translucent variant is no identity colour");
  }
  assert.equal(presenceColorSlot("#92610A"), 0);
  assert.equal(presenceColorSlot("#92610aff"), 0);
  assert.equal(presenceColorSlot(FALLBACK_PRESENCE_COLOR), null);
  assert.equal(presenceColorSlot("#fff"), null);
  assert.equal(presenceColorSlot("red"), null);
  assert.equal(presenceColorSlot(""), null);
});

test("the presence numbers the VS Code API's .d.ts names (changing one is a v2 of that API)", () => {
  assert.equal(FALLBACK_PRESENCE_COLOR, "#6b6666");
  assert.ok(!PRESENCE_COLORS.includes(FALLBACK_PRESENCE_COLOR as never), "the fallback is nobody's identity hue");
  assert.ok(contrast(WHITE, FALLBACK_PRESENCE_COLOR) >= 4.5);
  assert.equal(PRESENCE_MAX_SELECTION, 50);
  assert.equal(PRESENCE_MAX_CANVAS_BYTES, 16_000);
  assert.equal(PRESENCE_CURSOR_INTERVAL_MS, 33);
  assert.equal(PRESENCE_MAX_NAME, 24);
});

test("movedNotice: round-trips through parseMovedNotice; anything else is no notice (#208)", () => {
  assert.deepEqual(parseMovedNotice(movedNotice("acme/models", "processes/o2c.bpmn", "Petra")), {
    type: "bpmiq/moved", // legacy-name-ok: frozen wire value
    to: "processes/o2c.bpmn",
    room: "acme/models/processes/o2c.bpmn",
    by: "Petra",
  });
  for (const payload of [
    "not json",
    "null",
    JSON.stringify({ type: "other", to: "x.bpmn" }),
    JSON.stringify({ type: "bpmiq/moved" }), // legacy-name-ok
    JSON.stringify({ type: "bpmiq/moved", to: "" }), // legacy-name-ok
    JSON.stringify({ type: "bpmiq/moved", to: "../../etc/passwd", room: "a/b/../../etc/passwd" }), // legacy-name-ok
    JSON.stringify({ type: "bpmiq/moved", to: "p/x.bpmn" }), // legacy-name-ok
    JSON.stringify({ type: "bpmiq/moved", to: "p/x.bpmn", room: "a/b/p/other.bpmn" }), // legacy-name-ok
  ]) {
    assert.equal(parseMovedNotice(payload), undefined, payload);
  }
});

test("MOVED_NOTICE is frozen: a client built before any product rename still follows a move", () => {
  // Spelled in two halves ON PURPOSE: a search/replace of the product name
  // rewrites the constant and every fixture above in the same breath, and the
  // round-trip stays green — this spelling it cannot reach.
  const frozen = "bpm" + "iq/moved";
  assert.equal(MOVED_NOTICE, frozen);
  // what the Live Host sends is what an old client compares against …
  const sent = JSON.parse(movedNotice("acme/models", "processes/o2c.bpmn", "Petra")) as { type: string };
  assert.equal(sent.type, frozen);
  // … and a notice in the old spelling is still a notice
  const legacy = JSON.stringify({ type: frozen, to: "p/x.bpmn", room: "acme/models/p/x.bpmn", by: "Petra" });
  assert.equal(parseMovedNotice(legacy)?.to, "p/x.bpmn");
});

test("storeNotice: a failure and a store that worked round-trip; anything else is no notice", () => {
  assert.deepEqual(parseStoreNotice(storeNotice({ reason: "live.db refused it: disk I/O error", inLiveDb: false })), {
    type: STORE_NOTICE,
    stored: false,
    reason: "live.db refused it: disk I/O error",
    inLiveDb: false,
  });
  assert.equal(
    parseStoreNotice(storeNotice({ reason: "the file refused it: EACCES", inLiveDb: true }))?.inLiveDb,
    true,
  );
  assert.deepEqual(parseStoreNotice(storeNotice()), { type: STORE_NOTICE, stored: true });
  for (const payload of [
    "not json",
    "null",
    JSON.stringify({ type: "other", stored: false }),
    JSON.stringify({ type: STORE_NOTICE }),
    JSON.stringify({ type: STORE_NOTICE, stored: "no" }),
    movedNotice("acme/models", "processes/o2c.bpmn", "Petra"),
  ]) {
    assert.equal(parseStoreNotice(payload), undefined, payload);
  }
  // a moved notice is no store notice, and the other way round
  assert.equal(parseMovedNotice(storeNotice()), undefined);
});

test("repository images (#290): image types only, by extension, on the one route the Live Host serves", () => {
  assert.equal(repoImageType("docs/assets/map.png"), "image/png");
  assert.equal(repoImageType("Logo.SVG"), "image/svg+xml");
  assert.equal(repoImageType("photo.jpeg"), repoImageType("photo.jpg"));
  for (const path of ["notes.md", "page.html", "image", "docs.png/readme", ".png.exe", "x.constructor"]) {
    assert.equal(repoImageType(path), undefined, path);
  }
  // nothing a browser would run or render as a page
  for (const type of Object.values(REPO_IMAGE_TYPES)) assert.match(type, /^image\//);
  assert.equal(
    repoImageRoute("acme/models", "docs/a b/map.png"),
    "/api/repos/acme/models/image?path=docs%2Fa%20b%2Fmap.png",
  );
});

test("isUnreadableRefusal: a board the host would not open whole is told from a denied access", () => {
  // the Live Host's refusal of a board on disk its strict reader refuses (domain/rooms.ts)
  const unreadable = `processes/workshop.board is not a board ${UNREADABLE_DOCUMENT}: line 3 is no JSON`;
  assert.equal(isUnreadableRefusal(unreadable), true);
  assert.equal(isUnreadableRefusal(`auth failed: ${unreadable}`), true);
  for (const denied of ["permission-denied", "token expired", "no access to acme/models", ""]) {
    assert.equal(isUnreadableRefusal(denied), false, denied);
  }
});

test("SESSION_EXPIRED: a frozen wire value, never read as a denied access or an unreadable file", () => {
  // the Live Host sends it, the web editor and VS Code match on it: clients deploy apart from the host
  assert.equal(SESSION_EXPIRED, "session-expired");
  assert.notEqual(SESSION_EXPIRED, "permission-denied");
  assert.equal(isUnreadableRefusal(SESSION_EXPIRED), false);
});

test("isGoneRefusal: a file renamed, moved or deleted while the room was closed is told from a denied access", () => {
  const gone = goneReason("processes/order.bpmn");
  assert.match(gone, /^processes\/order\.bpmn is no longer in this repository: it was renamed, moved or deleted$/);
  assert.equal(isGoneRefusal(gone), true);
  assert.equal(isGoneRefusal(`auth failed: ${gone}`), true);
  for (const denied of ["permission-denied", "no such file: acme/models/processes/order.bpmn", ""]) {
    assert.equal(isGoneRefusal(denied), false, denied);
  }
});

test("HISTORY_RENEWED: a frozen wire value of its own, apart from a replaced document's", () => {
  assert.equal(HISTORY_RENEWED, "history-renewed");
  assert.notEqual(HISTORY_RENEWED, STALE_HISTORY);
});
