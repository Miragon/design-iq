/**
 * The subject of designIQ's engine kit (engine-kit.ts) on the Board engine: the
 * engine as designIQ registers it, its fixtures, the listed models every run is
 * handed and the hooks only its notation can answer, with the large board K13
 * runs on. engine-kit-board.test.ts runs K1 to K18 on it through designIQ's host,
 * engine-kit-direct.test.ts the engine checks (the kit's ./conformance)
 * directly. Not a test file itself, so that both take the same subject;
 * designIQ's, since it takes the engine from designIQ's registry.
 */
import { encodeBoard } from "@miragon/board-schema-model";

import { ENGINES } from "../src/engines.ts";
import { KIT_MAX_DOC_BYTES, type KitSubject, type Ops } from "./engine-kit.ts";
import {
  type Attrs,
  board,
  boxes,
  BROKEN,
  elementsOf,
  FIXTURES,
  FOREIGN_NAME,
  FOREIGN_NAME_BATCHES,
  FOREIGN_NAMES,
  GROUPED_TAIL,
  LEAK,
  LONG_GROUPED,
  LONG_GROUPED_BATCHES,
  LONG_IDS,
  NESTED,
  note,
  OUTLINE_LEAK,
  PATH,
  REFS,
  SMALL,
  snapshot,
  TAIL,
  TWINS,
  UNREADABLES,
  WALLED,
} from "./engine-kit-board-fixtures.ts";

/** the Board engine as designIQ registers it: made with designIQ's rule for a model's file (src/engines.ts) */
export const boardEngine = ENGINES["board"]!;

/** the first group of a text by id, else its first note: an element with a name to set */
function named(text: string): { id: string; key: "name" | "text"; value: string } | undefined {
  const elements = elementsOf(text);
  const ids = Object.keys(elements).sort();
  for (const type of ["group", "text"]) {
    const id = ids.find((i) => elements[i]!.kind === "node" && elements[i]!.type === type);
    if (id !== undefined && typeof elements[id]!.text === "string") {
      return { id, key: type === "group" ? "name" : "text", value: elements[id]!.text as string };
    }
  }
  return undefined;
}
/** the notes of a large board in a row */
export const ROW = 200;

/**
 * A board of notes in a grid, about 95 % of the size cap with `extra` elements
 * besides; every note's line of one length, so the count is exact. A note lies
 * `column(c)` right of 100,000 in its row (360 apart by default; a note is 280
 * wide), the rows 240 apart from 100,000 down, in `parent` if one is named.
 */
export function large(
  options: { column?: (c: number) => number; parent?: string; extra?: Record<string, Attrs> } = {},
): string {
  const { column = (c: number) => c * 360, parent, extra = {} } = options;
  const at = (i: number): [string, Attrs] => {
    const n = String(i).padStart(8, "0");
    const [x, y] = [100_000 + column(i % ROW), 100_000 + Math.floor(i / ROW) * 240];
    return [`n_${n}`, note(x, y, `Note ${n} of the large board.`, { z: "a", ...(parent ? { parent } : {}) })];
  };
  const notes = (n: number): Record<string, Attrs> => Object.fromEntries(Array.from({ length: n }, (_, i) => at(i)));
  const bytes = (n: number): number => Buffer.byteLength(board({ ...extra, ...notes(n) }));
  const unit = bytes(2) - bytes(1);
  const n = Math.floor((KIT_MAX_DOC_BYTES * 0.95 - bytes(0)) / unit);
  return board({ ...extra, ...notes(n) });
}

let LARGE: string | undefined;
/** the large board, built once */
export const largeBoard = (): string => (LARGE ??= large());

/** K13's batch: a note placed right of the content, an arrow from the first note to it */
export const LARGE_OPS: Ops = [
  { op: "add", kind: "note", text: "Large", as: "$large" },
  { op: "connect", source: "n_00000000", target: "$large", label: "feeds" },
];

export const SUBJECT: KitSubject = {
  engine: boardEngine,
  path: PATH,
  fixtures: FIXTURES,
  refs: REFS,
  noop: (text) => {
    const n = named(text);
    return n ? [{ op: "set", id: n.id, set: { [n.key]: n.value } }] : undefined;
  },
  rename: (text) => {
    const n = named(text);
    return n ? [{ op: "set", id: n.id, set: { [n.key]: `${n.value} renamed` } }] : undefined;
  },
  boxes,
  canaried: [
    { name: "outline-leak", text: OUTLINE_LEAK, canaries: LEAK },
    { name: "long ids", text: LONG_IDS, canaries: TAIL },
    { name: "long ids in a group", text: LONG_GROUPED, canaries: GROUPED_TAIL, batches: LONG_GROUPED_BATCHES },
    { name: "foreign names", text: FOREIGN_NAMES, canaries: FOREIGN_NAME, batches: FOREIGN_NAME_BATCHES },
  ],
  batch: (text, n): Ops => {
    const first = named(text);
    return Array.from({ length: n }, (_, i) =>
      i === 0 && first
        ? { op: "set", id: first.id, set: { [first.key]: `Kit ${i}` } }
        : { op: "add", kind: "note", text: `Kit ${i}` },
    );
  },
  unreadable: UNREADABLES,
  inapplicable: {
    on: SMALL,
    ops: [{ op: "set", id: "n_b", set: { text: "Check the new limit" } }],
    coEdit: (text) => {
      const { n_b: _gone, e_a_b: _with, ...rest } = elementsOf(text);
      return encodeBoard({ elements: rest, meta: snapshot(text).meta });
    },
  },
  // K13: one gated attempt near the cap, a note placed and an arrow facing; "K13 timings" below prints the
  // figures per runner, the costly placements and layouts included (a cascade of pushes, a group of every note
  // ungrouped, 2,000 notes grouped or removed, tidy on overlapping notes and on a pile). Not PR 3's 2 s: most of
  // an attempt is the validator's, whose checkModel reads a board strictly and extracts its graph twice (its
  // board check and its refs check), and the gate calls it before and after the change. On the 7.6 MB board
  // every attempt took 0.4 to 2.3 s on a 12-core VM that runs the Context Map's K13 at windows-latest's figure;
  // a loaded run of the note and the arrow took 4.7 s there. 8 s, and kitBoundOn's 20 s on windows-latest,
  // leave the slowest runner about twice its time.
  large: { text: largeBoard, ops: LARGE_OPS, boundMs: 8_000 },
  provoke: {
    usage: { on: SMALL, ops: [{ op: "add", kind: "note", text: "Placed", x: 10 }] },
    "not-found": { on: SMALL, ops: [{ op: "set", id: "n_nowhere", set: { text: "x" } }] },
    ambiguous: { on: TWINS, ops: [{ op: "set", id: "Ask finance", set: { color: "green" } }] },
    exists: { on: SMALL, ops: [{ op: "add", kind: "note", text: "Again", id: "n_a" }] },
    "not-a-model": { on: SMALL, ops: [{ op: "add", kind: "model", file: "processes/order-to-csh.bpmn" }] },
    "nested-board": { on: SMALL, ops: [{ op: "add", kind: "model", file: "processes/overview.board" }] },
    "cannot-show": { on: SMALL, ops: [{ op: "add", kind: "model", file: "processes/guide.md" }] },
    "group-cycle": { on: NESTED, ops: [{ op: "move", ids: ["n_outer"], in: "n_inner" }] },
    unsupported: { on: SMALL, ops: [{ op: "add", kind: "image", file: "images/landscape.png" }] },
    "no-room": { on: WALLED, ops: [{ op: "add", kind: "note", text: "Squeezed", rightOf: "n_a" }] },
    parse: { on: BROKEN, ops: [{ op: "title", name: "x" }] },
  },
};
