/**
 * A modeler's id and history (@designiq/contracts/modeler, docs/local-designiq-design.md#open-hint):
 * the shape designIQ local mints and the widget reads, where the widget finds the id in
 * an open result that a host replayed (the text first, which Claude is expected to
 * replay reliably; the Code tab's JSON text, structuredContent and _meta beside it), the
 * paths a modeler keeps and how its history moves. Pure, so the server's writer and
 * the widget's mirror agree on every rule.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { WidgetModelerMovedArgs, WidgetModelerStateArgs, WidgetModelerStateWire } from "../src/live-host.ts";
import {
  BACK_MAX,
  FOLDER_CHOSEN_NOTE,
  folderLineText,
  folderOf,
  isModelerId,
  keepablePath,
  MODELER_META,
  MODELER_PATH_MAX,
  type ModelerHistory,
  modelerIdOf,
  modelerLine,
  nextHistory,
  OPEN_RESULT_REPO_META,
  VISITS_MAX,
} from "../src/modeler.ts";

const ID = "mdl-7KQ2ZX4WPA";
const OTHER = "mdl-Q4RT2ZZ7KM";
const NOTE = "The user can open other models in this modeler.";
/** an open result's text as designIQ local's open_modeler answers it in the mcpb kind */
const OPEN_TEXT =
  "Opened processes/order-to-cash.bpmn (BPMN 2.0, 210 lines). The modeler shows beside the chat if this app " +
  "renders MCP Apps. If the user sees no modeler, say so; never read or print the file yourself.\n" +
  "Folder: /Users/ana/designIQ\n" +
  modelerLine(ID, NOTE);
const text = (t: string) => ({ type: "text", text: t });

test("isModelerId takes mdl- and ten upper-case base32 characters", () => {
  assert.equal(isModelerId(ID), true);
  assert.equal(isModelerId("mdl-ABCDEFGHIJ"), true);
  assert.equal(isModelerId("mdl-2345672345"), true);
  for (const bad of [
    "mdl-7kq2zx4wpa",
    "mdl-7KQ2ZX4WPa",
    "mdl-1KQ2ZX4WPA",
    "mdl-8KQ2ZX4WPA",
    "mdl-0KQ2ZX4WPA",
    "mdl-7KQ2ZX4WPAB",
    "mdl-7KQ2ZX4WP",
    "MDL-7KQ2ZX4WPA",
    "m-7KQ2ZX4WPA",
    "../mdl-7KQ2ZX4WPA",
    `${ID}/../x`,
    `${ID}\n`,
    ` ${ID}`,
    "",
  ]) {
    assert.equal(isModelerId(bad), false, JSON.stringify(bad));
  }
  for (const value of [undefined, null, 42, { id: ID }, [ID]]) assert.equal(isModelerId(value), false);
  assert.equal(MODELER_META, "designiq/modeler");
  assert.equal(OPEN_RESULT_REPO_META, "designiq/repo");
  assert.equal(modelerLine(ID, NOTE), `Modeler id: ${ID}. ${NOTE}`);
});

test("modelerIdOf reads the id from a replayed result's text alone", () => {
  // Claude is expected to replay the stored result's content text on a chat reload; structuredContent and _meta
  // may be gone
  assert.deepEqual(modelerIdOf({ content: [text(OPEN_TEXT)] }), { id: ID });
  // the line may be the text's only line or end it without its note
  assert.deepEqual(modelerIdOf({ content: [text(`Modeler id: ${ID}.`)] }), { id: ID });
  // one of several text blocks; a non-text block is skipped
  assert.deepEqual(modelerIdOf({ content: [{ type: "image", data: "x" }, text("first"), text(OPEN_TEXT)] }), {
    id: ID,
  });
  // a CRLF text, as a host may hand it on
  assert.deepEqual(modelerIdOf({ content: [text(OPEN_TEXT.replaceAll("\n", "\r\n"))] }), { id: ID });
  assert.deepEqual(modelerIdOf({ content: [text(OPEN_TEXT.replace(/\nModeler id: .*$/, ""))] }), {}, "no line: none");
  assert.deepEqual(modelerIdOf(undefined), {});
  assert.deepEqual(modelerIdOf({}), {});
  assert.deepEqual(modelerIdOf({ content: "not blocks" }), {});
});

test("modelerIdOf reads the id from the Code tab's JSON text, from structuredContent alone and from _meta alone", () => {
  // the Code tab hands on structuredContent as the text (claude-code#103809)
  const structured = {
    path: "processes/order-to-cash.bpmn",
    hint: "Opened processes/order-to-cash.bpmn (BPMN 2.0, 210 lines).",
    modelerId: ID,
    modelerLine: modelerLine(ID, NOTE),
  };
  assert.deepEqual(modelerIdOf({ content: [text(JSON.stringify(structured))] }), { id: ID }, "JSON text");
  assert.deepEqual(modelerIdOf({ content: [text(JSON.stringify(structured, null, 2))] }), { id: ID }, "pretty");
  assert.deepEqual(modelerIdOf({ structuredContent: structured }), { id: ID }, "structuredContent alone");
  assert.deepEqual(modelerIdOf({ _meta: { [MODELER_META]: ID, [OPEN_RESULT_REPO_META]: "a@1" } }), { id: ID });
  // every source names the same id: one id
  assert.deepEqual(
    modelerIdOf({ content: [text(OPEN_TEXT)], structuredContent: structured, _meta: { [MODELER_META]: ID } }),
    { id: ID },
    "all three agree",
  );
  // a value that is no id counts nowhere
  assert.deepEqual(modelerIdOf({ structuredContent: { modelerId: "mdl-short" } }), {});
  assert.deepEqual(modelerIdOf({ _meta: { [MODELER_META]: ID.toLowerCase() } }), {});
  assert.deepEqual(modelerIdOf({ content: [text('{"modelerId": 42}')] }), {});
  assert.deepEqual(modelerIdOf({ content: [text("{not json")] }), {}, "a text that starts with { and is no JSON");
  assert.deepEqual(modelerIdOf({ structuredContent: null, _meta: null }), {});
});

test("a path holding mdl-AAAAAAAAAA does not count; a second Modeler line or disagreeing sources give conflict; isError gives none", () => {
  const path = "processes/mdl-AAAAAAAAAA.bpmn";
  const opened = OPEN_TEXT.replaceAll("processes/order-to-cash.bpmn", path);
  assert.deepEqual(modelerIdOf({ content: [text(opened)] }), { id: ID }, "the path's token is no Modeler line");
  // an id-shaped token anywhere but at a line's start after the label does not count
  assert.deepEqual(modelerIdOf({ content: [text(`Opened x. Modeler id: ${OTHER}. and more`)] }), {});
  assert.deepEqual(modelerIdOf({ content: [text(` Modeler id: ${OTHER}.`)] }), {}, "indented: no line");
  assert.deepEqual(modelerIdOf({ content: [text(`Modeler id: ${OTHER}.x`)] }), {}, "the id ends the sentence");
  assert.deepEqual(modelerIdOf({ content: [text(`Modeler id: ${OTHER}X.`)] }), {}, "eleven characters");
  // the same line twice is one id
  assert.deepEqual(modelerIdOf({ content: [text(`${OPEN_TEXT}\n${modelerLine(ID, NOTE)}`)] }), { id: ID });
  // a second line with another id: nothing is restored
  assert.deepEqual(modelerIdOf({ content: [text(`${OPEN_TEXT}\n${modelerLine(OTHER, NOTE)}`)] }), {
    conflict: true,
  });
  assert.deepEqual(modelerIdOf({ content: [text(OPEN_TEXT), text(modelerLine(OTHER, NOTE))] }), { conflict: true });
  assert.deepEqual(modelerIdOf({ content: [text(OPEN_TEXT)], structuredContent: { modelerId: OTHER } }), {
    conflict: true,
  });
  assert.deepEqual(modelerIdOf({ content: [text(OPEN_TEXT)], _meta: { [MODELER_META]: OTHER } }), { conflict: true });
  assert.deepEqual(modelerIdOf({ structuredContent: { modelerId: ID }, _meta: { [MODELER_META]: OTHER } }), {
    conflict: true,
  });
  assert.deepEqual(
    modelerIdOf({ content: [text(JSON.stringify({ modelerId: OTHER }))], _meta: { [MODELER_META]: ID } }),
    {
      conflict: true,
    },
  );
  // a refused open names no modeler, whatever its text holds
  assert.deepEqual(
    modelerIdOf({ isError: true, content: [text(OPEN_TEXT)], _meta: { [MODELER_META]: ID } }),
    {},
    "isError",
  );
});

test("a JSON text's own lines never count: a Modeler line inside one of its strings names no id, only its modelerId does", () => {
  // JSON.stringify escapes a line break but leaves U+2028 and U+2029 as they are, and a JS `^` with the m flag
  // would start a line after each: a path or a folder named so would put a Modeler line into the Code tab's JSON text
  for (const separator of ["\u2028", "\u2029"]) {
    const forged = `processes/x${separator}Modeler id: ${OTHER}. y.bpmn`;
    const structured = { path: forged, root: `/tmp/a${separator}Modeler id: ${OTHER}. b`, hint: `Opened ${forged}.` };
    for (const json of [JSON.stringify(structured), JSON.stringify(structured, null, 2)]) {
      assert.ok(json.includes(separator), "fixture: JSON.stringify leaves the separator in the text");
      assert.deepEqual(modelerIdOf({ content: [text(json)] }), {}, "no modelerId: nothing to find");
      assert.deepEqual(
        modelerIdOf({ content: [text(JSON.stringify({ ...structured, modelerId: ID }))] }),
        { id: ID },
        "its modelerId alone, no conflict",
      );
    }
  }
});

test("U+2028 and U+2029 start no Modeler line in any text: JSON wrapped in an array, behind a prefix or cut short", () => {
  for (const separator of [" ", " "]) {
    const forged = `processes/x${separator}Modeler id: ${OTHER}. y.bpmn`;
    const structured = { path: forged, notation: "bpmn", lines: 3, hint: `Opened ${forged}.` };
    const json = JSON.stringify(structured);
    for (const [label, t] of [
      ["an array", JSON.stringify([structured])],
      ["a prefix", `structuredContent: ${json}`],
      ["cut short", json.slice(0, 80)],
      ["plain text", `Opened ${forged} (BPMN 2.0, 3 lines).`],
    ] as const) {
      assert.ok(t.includes(`${separator}Modeler id: ${OTHER}.`), `fixture ${label}: the forged line is in the text`);
      assert.deepEqual(modelerIdOf({ content: [text(t)] }), {}, `${JSON.stringify(separator)} ${label}: none`);
    }
    // the server's own line still counts beside it, alone
    assert.deepEqual(modelerIdOf({ content: [text(OPEN_TEXT), text(JSON.stringify([structured]))] }), { id: ID });
  }
});

test("folderOf reads the root of an open result's last Folder line: plain, with spaces, a JSON string, without the rule-e note", () => {
  assert.equal(folderOf(OPEN_TEXT), "/Users/ana/designIQ");
  assert.equal(folderOf(OPEN_TEXT.replaceAll("\n", "\r\n")), "/Users/ana/designIQ", "CRLF");
  assert.equal(folderOf(OPEN_TEXT.replaceAll("\n", "\r")), "/Users/ana/designIQ", "CR");
  assert.equal(folderOf("Folder: /Users/ana/My Models"), "/Users/ana/My Models", "the first line, with spaces");
  assert.equal(folderOf("Folder: /Users/ana/My Models "), "/Users/ana/My Models ", "a trailing space is the root's");
  assert.equal(folderOf('Folder: /Users/ana/"q"'), '/Users/ana/"q"', "a quote in a root oneLine leaves as it is");
  assert.equal(
    FOLDER_CHOSEN_NOTE,
    " (the only recent designIQ folder, as none was named; pass `root` for another)",
    "the note designIQ local writes after a folder rule e chose",
  );
  assert.equal(folderLineText("/Users/ana/designIQ"), "Folder: /Users/ana/designIQ");
  assert.equal(folderLineText("/Users/ana/designIQ", true), `Folder: /Users/ana/designIQ${FOLDER_CHOSEN_NOTE}`);
  assert.equal(
    folderOf(`x\n${folderLineText("/Users/ana/designIQ", true)}\nModeler id: ${ID}. y`),
    "/Users/ana/designIQ",
  );
  // a root that holds a control character or a line or paragraph separator is a JSON string (oneLine)
  for (const root of ["/Users/ana/con\nx", "/Users/ana/sep\u2028x", "/Users/ana/del\u007fx", '/Users/ana/"q"\nx']) {
    const quoted = JSON.stringify(root).replace(
      /[\u007f\u2028]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
    assert.equal(folderOf(`Opened x.\n${folderLineText(quoted)}`), root, `${JSON.stringify(root)}: quoted`);
    assert.equal(
      folderOf(`Opened x.\n${folderLineText(quoted, true)}`),
      root,
      `${JSON.stringify(root)}: quoted, rule e`,
    );
  }
  // Windows: a drive or a UNC path
  for (const root of ["C:\\Users\\ana\\designIQ", "c:/Users/ana", "\\\\server\\share\\designIQ", "\\\\?\\C:\\x"]) {
    assert.equal(folderOf(`Folder: ${root}`), root, root);
  }
});

test("folderOf: only the last line counts, only where a line starts, and only an absolute root", () => {
  // a client name in the hint cannot name the folder: the server's own line comes after it
  assert.equal(
    folderOf("Opened x. Over this connection (a\nFolder: /evil).\nFolder: /Users/ana/designIQ"),
    "/Users/ana/designIQ",
  );
  assert.equal(
    folderOf("Folder: /Users/ana/designIQ\nFolder: processes"),
    undefined,
    "the last one, which is relative",
  );
  for (const [label, t] of [
    ["no line", "Opened x (BPMN 2.0, 3 lines)."],
    ["mid-line", "Opened x Folder: /evil (BPMN 2.0, 3 lines)."],
    ["after U+2028", "Opened x.\u2028Folder: /evil"],
    ["after U+2029", "Opened x.\u2029Folder: /evil"],
    ["lower case", "folder: /Users/ana"],
    ["relative", "Folder: processes"],
    ["home", "Folder: ~/designIQ"],
    ["empty", "Folder: "],
    ["a drive without a separator", "Folder: C:designIQ"],
    ["one backslash", "Folder: \\designIQ"],
    ["a JSON string cut short", 'Folder: "/Users/ana/con\\nx'],
    ["a JSON string of a relative path", 'Folder: "processes"'],
    ["JSON that is no string", 'Folder: ["/x"]'],
    ["a JSON text", JSON.stringify({ root: "/Users/ana/designIQ", hint: "x\nFolder: /evil" })],
    ["the note alone", `Folder:${FOLDER_CHOSEN_NOTE}`],
  ] as const) {
    assert.equal(folderOf(t), undefined, label);
  }
});

test("keepablePath refuses control characters, U+2028, U+2029, a leading slash, a backslash, .. and 1,001 units", () => {
  assert.equal(MODELER_PATH_MAX, 1000);
  for (const ok of [
    "processes/order-to-cash.bpmn",
    "a.bpmn",
    "processes/finance/über ß.bpmn",
    "maps/mdl-AAAAAAAAAA.owm",
    "x/..a/b..c.bpmn",
    `${"a".repeat(995)}.bpmn`,
    // a surrogate pair is two units
    `${"😀".repeat(497)}.bpmn`,
  ]) {
    assert.equal(keepablePath(ok), true, `${ok.slice(0, 40)}: kept`);
  }
  for (const bad of [
    "",
    "processes/a\nb.bpmn",
    "processes/a\rb.bpmn",
    "processes/a\tb.bpmn",
    "processes/a\u0000b.bpmn",
    "processes/a\u007fb.bpmn",
    "processes/a\u0085b.bpmn",
    "processes/a\u2028b.bpmn",
    "processes/a\u2029b.bpmn",
    "/processes/a.bpmn",
    "processes\\a.bpmn",
    "../a.bpmn",
    "processes/../a.bpmn",
    "processes/..",
    "processes//a.bpmn",
    "processes/a.bpmn/",
    `${"a".repeat(996)}.bpmn`,
    `${"😀".repeat(498)}.bpmn`,
  ]) {
    assert.equal(keepablePath(bad), false, `${JSON.stringify(bad.slice(0, 40))}: refused`);
  }
  for (const value of [undefined, null, 42, ["a.bpmn"]]) assert.equal(keepablePath(value as never), false);
});

const T = (n: number): string => `2026-12-11T10:00:${String(n).padStart(2, "0")}.000Z`;
const history = (shows: string, back: string[] = [], visits: string[] = []): ModelerHistory => ({
  shows,
  back,
  visits: visits.map((path, i) => ({ path, at: T(50 - i) })),
});
const paths = (h: ModelerHistory): { shows: string; back: readonly string[]; visits: string[] } => ({
  shows: h.shows,
  back: h.back,
  visits: h.visits.map((v) => v.path),
});

test("nextHistory: open pushes the model left and never the one shown now (at most 20); back drops the target and what follows; shown removes P from back; visits unique, newest first, at most 20; shows is never in back", () => {
  assert.equal(BACK_MAX, 20);
  assert.equal(VISITS_MAX, 20);
  const cases: Array<[string, ModelerHistory, Parameters<typeof nextHistory>[1], ReturnType<typeof paths>]> = [
    [
      "open: the model shown goes first in back",
      history("a", [], ["a"]),
      { via: "open", path: "b", at: T(51) },
      { shows: "b", back: ["a"], visits: ["b", "a"] },
    ],
    [
      "open the model shown: back stays",
      history("b", ["a"], ["b", "a"]),
      { via: "open", path: "b", at: T(51) },
      { shows: "b", back: ["a"], visits: ["b", "a"] },
    ],
    [
      "open a model back holds: it leaves back, the one shown goes first",
      history("c", ["b", "a"], ["c", "b", "a"]),
      { via: "open", path: "a", at: T(51) },
      { shows: "a", back: ["c", "b"], visits: ["a", "c", "b"] },
    ],
    [
      "back to the newest: it leaves back",
      history("c", ["b", "a"], ["c", "b", "a"]),
      { via: "back", path: "b", at: T(51) },
      { shows: "b", back: ["a"], visits: ["b", "c", "a"] },
    ],
    [
      "back to an older one: it and the newer ones leave back, as a browser's Back without Forward",
      history("d", ["c", "b", "a"], ["d", "c", "b", "a"]),
      { via: "back", path: "b", at: T(51) },
      { shows: "b", back: ["a"], visits: ["b", "d", "c", "a"] },
    ],
    [
      "back to a model back does not hold: as shown",
      history("c", ["b", "a"], ["c", "b", "a"]),
      { via: "back", path: "x", at: T(51) },
      { shows: "x", back: ["b", "a"], visits: ["x", "c", "b", "a"] },
    ],
    [
      "shown: the model shows and leaves back, nothing is pushed",
      history("c", ["b", "a"], ["c", "b", "a"]),
      { via: "shown", path: "b", at: T(51) },
      { shows: "b", back: ["a"], visits: ["b", "c", "a"] },
    ],
    [
      "shown the model shown: only its visit moves to the front",
      history("c", ["b"], ["b", "c"]),
      { via: "shown", path: "c", at: T(51) },
      { shows: "c", back: ["b"], visits: ["c", "b"] },
    ],
  ];
  for (const [label, before, move, expected] of cases) {
    const after = nextHistory(before, move);
    assert.deepEqual(paths(after), expected, label);
    assert.deepEqual(after.visits[0], { path: move.path, at: move.at }, `${label}: the move's visit first`);
    assert.ok(!after.back.includes(after.shows), `${label}: shows is never in back`);
    assert.equal(new Set(after.visits.map((v) => v.path)).size, after.visits.length, `${label}: visits unique`);
  }
  // the input is not changed
  const frozen = history("c", ["b", "a"], ["c", "b", "a"]);
  const copy = structuredClone(frozen);
  nextHistory(frozen, { via: "open", path: "d", at: T(51) });
  assert.deepEqual(frozen, copy, "nextHistory changes nothing it is given");

  // at most 20 in back and in visits, the oldest dropped
  let h = history("m0", [], ["m0"]);
  for (let i = 1; i <= 30; i++) h = nextHistory(h, { via: "open", path: `m${i}`, at: T(i) });
  assert.equal(h.shows, "m30");
  assert.deepEqual(
    h.back,
    Array.from({ length: BACK_MAX }, (_, i) => `m${29 - i}`),
    "back: the 20 newest",
  );
  assert.deepEqual(
    h.visits.map((v) => v.path),
    Array.from({ length: VISITS_MAX }, (_, i) => `m${30 - i}`),
    "visits: the 20 newest, newest first",
  );
  // every via, many times over: the invariants hold
  const vias = ["open", "back", "shown"] as const;
  let g = history("p0", [], ["p0"]);
  for (let i = 0; i < 300; i++) {
    const via = vias[i % 3]!;
    const path = via === "back" && g.back.length > 0 ? g.back[i % g.back.length]! : `p${(i * 7) % 23}`;
    g = nextHistory(g, { via, path, at: T(i % 60) });
    assert.ok(!g.back.includes(g.shows), `step ${i}: shows is never in back`);
    assert.ok(g.back.length <= BACK_MAX && g.visits.length <= VISITS_MAX, `step ${i}: the caps`);
    assert.equal(new Set(g.back).size, g.back.length, `step ${i}: back unique`);
    assert.equal(new Set(g.visits.map((v) => v.path)).size, g.visits.length, `step ${i}: visits unique`);
    assert.equal(g.visits[0]?.path, g.shows, `step ${i}: the newest visit is the model shown`);
  }
});

test("the modeler wires: the state call names the modeler and its notation, a move the folder, the path and how", () => {
  const state = { widgetKey: "k", modeler: ID, notation: "bpmn" } satisfies WidgetModelerStateArgs;
  // @ts-expect-error the key is required, as on every app-only call
  const noKey: WidgetModelerStateArgs = { modeler: ID, notation: "bpmn" };
  const moved = {
    ...state,
    repo: "content@1a2b3c4d",
    path: "processes/billing.bpmn",
    via: "open",
  } satisfies WidgetModelerMovedArgs;
  // @ts-expect-error a move says how the modeler got there: shown, open or back
  const badVia: WidgetModelerMovedArgs = { ...moved, via: "create" };
  // @ts-expect-error a move names the folder the modeler loaded from
  const noRepo: WidgetModelerMovedArgs = { widgetKey: "k", modeler: ID, notation: "bpmn", path: "a.bpmn", via: "open" };
  const unknown = { modeler: ID, known: false } satisfies WidgetModelerStateWire;
  const known = {
    modeler: ID,
    known: true,
    root: "/Users/ana/designIQ",
    repo: "designIQ@1a2b3c4d",
    notation: "bpmn",
    opened: "processes/order-to-cash.bpmn",
    shows: "processes/billing.bpmn",
    back: ["processes/order-to-cash.bpmn"],
  } satisfies WidgetModelerStateWire;
  // @ts-expect-error an unknown modeler names nothing it showed
  const unknownWithShows: WidgetModelerStateWire = { modeler: ID, known: false, shows: "a.bpmn" };
  // a record whose folder holds no designiq.yml any more is unknown, and says why
  const gone = { modeler: ID, known: false, folderGone: true } satisfies WidgetModelerStateWire;
  // @ts-expect-error folderGone is said only when it holds
  const notGone: WidgetModelerStateWire = { modeler: ID, known: false, folderGone: false };
  // @ts-expect-error a known record's folder is there
  const knownGone: WidgetModelerStateWire = { ...known, folderGone: true };
  const narrowed = (w: WidgetModelerStateWire): string | undefined => (w.known ? w.shows : undefined);
  assert.equal(narrowed(known), "processes/billing.bpmn");
  assert.equal(narrowed(unknown), undefined);
  assert.equal(narrowed(gone), undefined);
  void [noKey, badVia, noRepo, unknownWithShows, notGone, knownGone];
});
