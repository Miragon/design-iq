/**
 * The modelers' records (src/domain/modelers.ts, src/adapters/fs/modelers.ts,
 * docs/local-designiq-design.md#the-designiq-workspace-and-recent-folders): one
 * small JSON file per modeler id beside the state file, paths and times only,
 * written before the open call answers so the other process of a host finds it at
 * once, read fresh on every call, a corrupt, oversized, unreadable or newer record
 * read as unknown and never written over, pruned on each mint (90 days, 200 by
 * mtime, never one changed within the hour), 0600 in a 0700 folder on POSIX, no
 * mode and a held rename tried again on Windows; Open…'s Recent derived from the
 * records' visits (recentPaths). Part of test:portable.
 */
import assert from "node:assert/strict";
import fs, {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join, posix, win32 } from "node:path";
import { mock, test } from "node:test";

import { BACK_MAX, isModelerId, VISITS_MAX } from "@designiq/contracts/modeler";

import { fsModelers } from "../src/adapters/fs/modelers.ts";
import {
  applyMove,
  mintModelerId,
  MODELER_MAX_AGE_DAYS,
  type ModelerRecord,
  MODELERS_MAX,
  newRecord,
  oneLine,
  parseRecord,
  PRUNE_SPARE_MS,
  RECENT_MAX,
  recentPaths,
  RECORD_MAX_BYTES,
  recordText,
  stateLine,
  stateRow,
  TEMP_MAX_AGE_MS,
} from "../src/domain/modelers.ts";
import { startContenders } from "./contenders.ts";
import { fault } from "./fs-fault.ts";
import { tempDir } from "./temp-dir.ts";

const ROOT = "/Users/ana/designIQ";
const A = "processes/order-to-cash.bpmn";
const B = "processes/billing.bpmn";
const C = "processes/finance/invoice.bpmn";
const NOW = new Date("2026-12-11T12:00:00.000Z");
const DAY = 24 * 3600 * 1000;

/** a modelers folder that does not exist yet, below a fresh temp folder, and the log lines the adapter wrote */
function store(opts: Parameters<typeof fsModelers>[2] = {}): {
  dir: string;
  lines: string[];
  modelers: ReturnType<typeof fsModelers>;
} {
  const dir = join(tempDir("designiq-modelers-"), "designIQ", "modelers");
  const lines: string[] = [];
  return { dir, lines, modelers: fsModelers(dir, (line) => lines.push(line), opts) };
}

/** the record files in `dir`, sorted */
const records = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);

/** a record as designIQ writes it, for a test to plant */
function planted(id: string, over: Record<string, unknown> = {}): string {
  return `${JSON.stringify({ ...newRecord({ id, root: ROOT, notation: "bpmn", path: A, at: NOW.toISOString() }), ...over }, null, 2)}\n`;
}

/** sets a file's mtime (and atime) to `at` */
const touch = (file: string, at: Date): void => utimesSync(file, at, at);

test("mintModelerId: each of the 32 characters reachable", () => {
  const seen = new Set<string>();
  for (let b = 0; b < 256; b++) {
    const id = mintModelerId(new Uint8Array(10).fill(b));
    assert.ok(isModelerId(id), `${b}: ${id}`);
    for (const ch of id.slice(4)) seen.add(ch);
  }
  assert.deepEqual([...seen].sort().join(""), "234567ABCDEFGHIJKLMNOPQRSTUVWXYZ", "every base32 character");
  // each byte masked with 31, in order: the low five bits pick the character
  assert.equal(mintModelerId(Uint8Array.from([0, 1, 25, 26, 31, 32, 63, 255, 224, 7])), "mdl-ABZ27A77AH");
  assert.throws(() => mintModelerId(new Uint8Array(9)), /ten bytes/);
});

test("mint writes the record before it returns; a second adapter on the same folder reads it at once", () => {
  const { dir, modelers, lines } = store({ now: () => NOW });
  assert.equal(modelers.dir, dir);
  assert.equal(modelers.count(), 0, "no folder yet: none");
  assert.deepEqual(modelers.latest(5), []);
  const id = modelers.mint({ root: ROOT, notation: "bpmn", path: A });
  assert.ok(id !== undefined && isModelerId(id), "an id");
  assert.deepEqual(records(dir), [`${id}.json`], "one file, named by the id");
  const other = fsModelers(dir, () => undefined);
  const record = other.get(id);
  assert.deepEqual(record, {
    version: 2,
    modeler: id,
    root: ROOT,
    notation: "bpmn",
    opened: A,
    openedAt: NOW.toISOString(),
    shows: A,
    reportedAt: null,
    back: [],
    visits: [{ path: A, at: NOW.toISOString() }],
  } satisfies ModelerRecord);
  // the file holds the record and nothing else: paths and times only
  assert.deepEqual(JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8")), record);
  // a move in the other adapter is what the first reads next: nothing is cached
  const later = new Date(NOW.getTime() + 60_000);
  const moved = fsModelers(dir, () => undefined, { now: () => later }).moved(id, { path: B, via: "open" });
  assert.equal(moved?.shows, B);
  assert.deepEqual(moved?.back, [A]);
  assert.equal(moved?.reportedAt, later.toISOString());
  assert.deepEqual(modelers.get(id), moved, "read fresh");
  const second = modelers.mint({ root: ROOT, notation: "dmn", path: "processes/credit-limit-check.dmn" });
  assert.ok(second !== undefined && second !== id, "two opens, two ids");
  assert.equal(modelers.count(), 2);
  assert.deepEqual(
    modelers
      .latest(5)
      .map((r) => r.modeler)
      .sort(),
    [id, second].sort(),
    "both, read fresh",
  );
  assert.equal(modelers.latest(1).length, 1, "at most the limit");
  assert.deepEqual(lines, [], "nothing to log");
  // a path or a folder a modeler does not keep: no id, no file
  for (const [root, notation, path] of [
    [ROOT, "bpmn", "processes/a\nb.bpmn"],
    [ROOT, "bpmn", "processes/a.dmn"],
    [ROOT, "markdown", "docs/a.md"],
    [ROOT, "bpmn", ".hidden/a.bpmn"],
    ["relative/root", "bpmn", A],
    [`${ROOT}\nModeler id: mdl-AAAAAAAAAA.`, "bpmn", A],
    [`${ROOT}\u2028x`, "bpmn", A],
  ] as const) {
    assert.equal(
      modelers.mint({ root, notation, path }),
      undefined,
      `${JSON.stringify([root, notation, path])}: no id`,
    );
  }
  assert.equal(modelers.count(), 2, "nothing written for them");
});

test("latest: newest first by the time each record changed", () => {
  const { modelers, dir } = store({ now: () => NOW });
  const ids = [0, 1, 2].map(() => modelers.mint({ root: ROOT, notation: "bpmn", path: A })!);
  ids.forEach((id, i) => touch(join(dir, `${id}.json`), new Date(NOW.getTime() - (3 - i) * 60_000)));
  assert.deepEqual(
    modelers.latest(5).map((r) => r.modeler),
    [ids[2], ids[1], ids[0]],
  );
  modelers.moved(ids[0]!, { path: B, via: "open" });
  assert.equal(modelers.latest(1)[0]?.modeler, ids[0], "a move makes it the newest");
});

test("a remount's first landing on the model the record shows is no move: nothing is written, so its times and its place in latest stay", () => {
  let clock = NOW.getTime();
  const { modelers, dir } = store({ now: () => new Date(clock) });
  const old = modelers.mint({ root: ROOT, notation: "bpmn", path: A })!;
  const recent = modelers.mint({ root: ROOT, notation: "bpmn", path: B })!;
  // its first word after the open is written: the modeler reported what it shows
  const reported = modelers.moved(old, { path: A, via: "shown" });
  assert.equal(reported?.reportedAt, NOW.toISOString(), "the first shown sets reportedAt");
  touch(join(dir, `${old}.json`), new Date(NOW.getTime() - 3 * DAY));
  touch(join(dir, `${recent}.json`), new Date(NOW.getTime() - 10 * 60_000));
  const file = join(dir, `${old}.json`);
  const before = { text: readFileSync(file, "utf8"), mtime: statSync(file).mtimeMs };
  // three days later the old chat is opened only to read it: its modeler lands on A again
  clock += 3 * DAY;
  const again = modelers.moved(old, { path: A, via: "shown" });
  assert.deepEqual(again, reported, "the record as it was");
  assert.deepEqual({ text: readFileSync(file, "utf8"), mtime: statSync(file).mtimeMs }, before, "nothing written");
  assert.deepEqual(
    modelers.latest(2).map((r) => r.modeler),
    [recent, old],
    "the modeler whose model changed most recently stays first",
  );
  // a landing on another model, or an open of the same one, is a move and is written
  assert.equal(modelers.moved(old, { path: A, via: "open" })?.reportedAt, new Date(clock).toISOString());
  assert.equal(modelers.latest(1)[0]?.modeler, old);
  // a record that has said nothing yet takes its first shown, the same model as its open
  const fresh = modelers.mint({ root: ROOT, notation: "bpmn", path: C })!;
  assert.equal(modelers.moved(fresh, { path: C, via: "shown" })?.reportedAt, new Date(clock).toISOString());
});

test("latest with a filter: the newest records it keeps, read past newer ones it does not, up to the limit", () => {
  const { modelers, dir } = store({ now: () => NOW });
  const OTHER = "/Users/ana/elsewhere";
  const mine = [0, 1].map(() => modelers.mint({ root: ROOT, notation: "bpmn", path: A })!);
  const theirs = Array.from({ length: 50 }, () => modelers.mint({ root: OTHER, notation: "bpmn", path: B })!);
  mine.forEach((id, i) => touch(join(dir, `${id}.json`), new Date(NOW.getTime() - (2 - i) * 60_000)));
  // the other folder's 50 changed later than both of this folder's
  theirs.forEach((id, i) => touch(join(dir, `${id}.json`), new Date(NOW.getTime() + (i + 1) * 1000)));
  const here = (r: ModelerRecord): boolean => r.root === ROOT;
  assert.deepEqual(
    modelers.latest(50).map((r) => r.root),
    Array<string>(50).fill(OTHER),
    "no filter: the 50 changed most recently, whatever their folder",
  );
  assert.deepEqual(
    modelers.latest(50, here).map((r) => r.modeler),
    [mine[1], mine[0]],
    "this folder's, newest first, past the 50 newer of the other",
  );
  assert.deepEqual(
    modelers.latest(1, here).map((r) => r.modeler),
    [mine[1]],
    "at most the limit",
  );
  assert.deepEqual(
    modelers.latest(5, () => false),
    [],
    "none kept: none",
  );
});

test(
  "mode 0600 in a 0700 folder, no temp file left (skipped on win32)",
  { skip: process.platform === "win32" ? "Windows keeps no POSIX modes; the profile's ACL guards the file" : false },
  () => {
    const { dir, modelers } = store();
    const id = modelers.mint({ root: ROOT, notation: "bpmn", path: A })!;
    modelers.moved(id, { path: B, via: "open" });
    assert.equal(statSync(join(dir, `${id}.json`)).mode & 0o777, 0o600);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.deepEqual(records(dir), [`${id}.json`], "no temp file left");
  },
);

test("an id that is not a modeler id never reaches the file system", (t) => {
  const { dir, modelers } = store();
  modelers.mint({ root: ROOT, notation: "bpmn", path: A });
  const bad = [
    "../state",
    "../../etc/passwd",
    "mdl-aaaaaaaaaa",
    "mdl-AAAAAAAAAA/../x",
    "",
    "con",
    "mdl-AAAAAAAAAA\u0000",
  ];
  const spies = (["readFileSync", "statSync", "writeFileSync", "renameSync", "existsSync", "openSync"] as const).map(
    (name) => fault(fs, name, () => undefined),
  );
  t.after(() => spies.forEach((s) => s.restore()));
  for (const id of bad) {
    assert.equal(modelers.get(id), undefined, `${JSON.stringify(id)}: unknown`);
    assert.equal(modelers.moved(id, { path: B, via: "open" }), undefined, `${JSON.stringify(id)}: no move`);
  }
  spies.forEach((s) => s.restore());
  for (const s of spies) assert.equal(s.calls(), 0, "no file call for an id that is no modeler id");
  assert.equal(records(dir).length, 1);
});

test("a corrupt record reads as unknown and the next mint does not touch it; one above 256 KiB, unreadable or of version 3 keeps its bytes after moved", () => {
  const { dir, modelers, lines } = store({ now: () => NOW });
  mkdirSync(dir, { recursive: true });
  const corrupt = [
    ["mdl-CCCCCCCCCA", "{not json"],
    ["mdl-CCCCCCCCCB", "[]"],
    ["mdl-CCCCCCCCCC", planted("mdl-CCCCCCCCCC", { root: "relative/root" })],
    ["mdl-CCCCCCCCCD", planted("mdl-CCCCCCCCCD", { modeler: "mdl-DDDDDDDDDD" })],
    ["mdl-CCCCCCCCCE", planted("mdl-CCCCCCCCCE", { version: "1" })],
  ] as const;
  for (const [id, text] of corrupt) writeFileSync(join(dir, `${id}.json`), text);
  for (const [id] of corrupt) assert.equal(modelers.get(id), undefined, `${id}: unknown`);
  assert.equal(lines.length, 1, "one log line, however many it read");
  assert.match(lines[0]!, /modeler record .*mdl-CCCCCCCCCA\.json is not designIQ's format/);
  assert.ok(!lines[0]!.includes("not json"), "the log names no file text");
  const id = modelers.mint({ root: ROOT, notation: "bpmn", path: A });
  assert.ok(id !== undefined);
  for (const [cid, text] of corrupt) {
    assert.equal(readFileSync(join(dir, `${cid}.json`), "utf8"), text, `${cid}: the mint left it`);
    assert.equal(modelers.moved(cid, { path: B, via: "open" }), undefined, `${cid}: no move`);
    assert.equal(readFileSync(join(dir, `${cid}.json`), "utf8"), text, `${cid}: the move left it`);
  }

  // a record of a newer designIQ, one larger than designIQ writes, one it cannot read: kept byte for byte
  const newer = "mdl-NNNNNNNNNA";
  const newerText = planted(newer, { version: 3, extra: "a newer field" });
  writeFileSync(join(dir, `${newer}.json`), newerText);
  const big = "mdl-NNNNNNNNNB";
  const bigText = planted(big, { pad: "x".repeat(RECORD_MAX_BYTES) });
  writeFileSync(join(dir, `${big}.json`), bigText);
  const folder = "mdl-NNNNNNNNNC";
  mkdirSync(join(dir, `${folder}.json`));
  const fresh = fsModelers(dir, (line) => lines.push(line), { now: () => NOW });
  for (const [nid, text] of [
    [newer, newerText],
    [big, bigText],
  ] as const) {
    assert.equal(fresh.get(nid), undefined, `${nid}: unknown`);
    assert.equal(fresh.moved(nid, { path: B, via: "open" }), undefined, `${nid}: no move`);
    assert.equal(readFileSync(join(dir, `${nid}.json`), "utf8"), text, `${nid}: its bytes stay`);
  }
  assert.equal(fresh.get(folder), undefined, "a folder in its place: unknown");
  assert.equal(fresh.moved(folder, { path: B, via: "open" }), undefined);
  assert.ok(statSync(join(dir, `${folder}.json`)).isDirectory(), "nothing written over it");
  assert.equal(lines.length, 2, "one more line, for the new adapter (process)");
  assert.match(lines[1]!, /modeler record .* was written by a newer designIQ \(version 3\); it is left as it is/);
  assert.equal(RECORD_MAX_BYTES, 256 * 1024);
});

test(
  "POSIX: a record this user may not read is unknown and keeps its bytes",
  {
    skip:
      process.platform === "win32" || process.getuid?.() === 0
        ? "file modes do not keep this user out (Windows, root)"
        : false,
  },
  () => {
    const { dir, modelers, lines } = store();
    const id = modelers.mint({ root: ROOT, notation: "bpmn", path: A })!;
    const before = readFileSync(join(dir, `${id}.json`), "utf8");
    chmodSync(join(dir, `${id}.json`), 0o000);
    try {
      assert.equal(modelers.get(id), undefined);
      assert.equal(modelers.moved(id, { path: B, via: "open" }), undefined);
    } finally {
      chmodSync(join(dir, `${id}.json`), 0o600);
    }
    assert.equal(readFileSync(join(dir, `${id}.json`), "utf8"), before, "kept");
    assert.match(lines[0] ?? "", /modeler record .* unreadable \(EACCES\); it is left as it is/);
  },
);

test("parseRecord drops what designIQ did not write (relative or control-character root, .., a backslash, a notation no modeler opens, a back entry no modeler opens); Windows roots with path.win32", () => {
  const id = "mdl-7KQ2ZX4WPA";
  const base = newRecord({ id, root: ROOT, notation: "bpmn", path: A, at: NOW.toISOString() });
  const text = (over: Record<string, unknown>): string => JSON.stringify({ ...base, ...over });
  const ok = (over: Record<string, unknown>, p = posix) => {
    const parsed = parseRecord(text(over), p);
    assert.ok(parsed.ok, `${JSON.stringify(over).slice(0, 80)}: reads`);
    return parsed.record;
  };
  const corrupt = (over: Record<string, unknown>, label: string, p = posix): void => {
    assert.deepEqual(parseRecord(text(over), p), { ok: false, why: "corrupt" }, label);
  };
  assert.deepEqual(ok({}), base, "what designIQ writes reads back whole");
  assert.deepEqual(base.back, []);
  assert.equal(base.reportedAt, null);
  // what makes a record corrupt: a bad root, notation, opened or shows (or the record's own frame)
  corrupt({ root: "relative/root" }, "a relative root");
  corrupt({ root: `${ROOT}\nx` }, "a root with a line break");
  corrupt({ root: `${ROOT}\u0085x` }, "a root with a C1 control");
  corrupt({ root: `${ROOT}\u2029x` }, "a root with a paragraph separator");
  corrupt({ root: `/${"r".repeat(4096)}` }, "a root past 4,096 characters");
  corrupt({ root: 7 }, "a root that is no string");
  corrupt({ notation: "markdown", opened: "a.md", shows: "a.md" }, "a notation no modeler opens");
  corrupt({ notation: "nothing" }, "no notation");
  corrupt({ opened: "processes/../a.bpmn" }, "an opened path with ..");
  corrupt({ shows: "processes\\a.bpmn" }, "a shows path with a backslash");
  corrupt({ shows: "/processes/a.bpmn" }, "an absolute shows path");
  corrupt({ shows: "docs/a.md" }, "a shows path no modeler opens");
  corrupt({ shows: "boards/a.board" }, "a shows path of a board");
  corrupt({ opened: "processes/a.dmn" }, "an opened path of another notation than the record's");
  corrupt({ opened: ".git/a.bpmn" }, "a hidden segment");
  corrupt({ shows: "" }, "an empty shows");
  corrupt({ modeler: "mdl-short" }, "a modeler that is no id");
  corrupt({ openedAt: "yesterday" }, "an openedAt that is no time");
  corrupt({ version: 0 }, "version 0");
  assert.deepEqual(parseRecord(text({ version: 3 }), posix), { ok: false, why: "newer", version: 3 }, "version 3");
  assert.deepEqual(parseRecord("[]", posix), { ok: false, why: "corrupt" });
  assert.deepEqual(parseRecord("null", posix), { ok: false, why: "corrupt" });
  assert.deepEqual(parseRecord("{", posix), { ok: false, why: "corrupt" });
  // what is dropped: a bad entry of back or visits, any field designIQ does not write
  const r = ok({
    shows: B,
    back: [
      A,
      "docs/a.md",
      "boards/a.board",
      "../x.bpmn",
      "processes\\b.bpmn",
      7,
      `processes/c\u2028.bpmn`,
      B,
      A,
      C,
      ...Array.from({ length: 30 }, (_, i) => `p/m${i}.bpmn`),
    ],
    visits: [
      { path: B, at: NOW.toISOString() },
      { path: "docs/a.md", at: NOW.toISOString() },
      { path: A, at: "not a time" },
      { path: A, at: NOW.toISOString() },
      { path: B, at: NOW.toISOString() },
      "x",
      ...Array.from({ length: 30 }, (_, i) => ({ path: `p/v${i}.bpmn`, at: NOW.toISOString() })),
    ],
    reportedAt: "not a time",
    extra: "a field designIQ does not write",
  });
  assert.deepEqual(r.back.slice(0, 3), [A, C, "p/m0.bpmn"], "back: a modeler's paths, once, never shows");
  assert.equal(r.back.length, BACK_MAX, "back: at most 20");
  assert.deepEqual(
    r.visits.slice(0, 3).map((v) => v.path),
    [B, A, "p/v0.bpmn"],
    "visits: a modeler's paths, times only, once",
  );
  assert.equal(r.visits.length, VISITS_MAX, "visits: at most 20");
  assert.equal(r.reportedAt, null, "a reportedAt that is no time reads as never");
  assert.ok(!("extra" in r), "no field designIQ does not write");
  assert.deepEqual(ok({ back: "x", visits: null }).back, [], "back that is no list: empty");
  // Windows roots: absolute by path.win32, relative ones not
  for (const root of ["C:\\Users\\ana\\designIQ", "\\\\server\\share\\designIQ", "D:/models"]) {
    assert.equal(ok({ root }, win32).root, root, `${root}: a Windows root`);
  }
  for (const root of ["Users\\ana", "C:relative"]) corrupt({ root }, `${root}: relative on Windows`, win32);
  corrupt({ root: "C:\\Users\\ana" }, "a Windows root is no POSIX root");
});

test("schema 2: a record follows its modeler across notations; version 1 still reads; every write is version 2", () => {
  const id = "mdl-7KQ2ZX4WPA";
  const at = NOW.toISOString();
  const D = "processes/credit-limit-check.dmn";
  const W = "maps/tea-shop.owm";
  const V = "chains/porter.vc.json";
  const base = newRecord({ id, root: ROOT, notation: "bpmn", path: A, at });
  assert.equal(base.version, 2, "a new record is version 2");
  const read = (over: Record<string, unknown>): ModelerRecord => {
    const parsed = parseRecord(JSON.stringify({ ...base, ...over }), posix);
    assert.ok(parsed.ok, `${JSON.stringify(over).slice(0, 80)}: reads`);
    return parsed.record;
  };
  // version 1, as an older designIQ wrote it: reads, and writes back as version 2
  const v1 = read({ version: 1 });
  assert.deepEqual(v1, base, "version 1 reads as the record it is");
  assert.match(recordText(v1), /^\{\n {2}"version": 2,\n/, "written back as version 2");
  // opened with a .bpmn, it shows a .dmn; Back and the visits hold models of other notations
  const r = read({
    shows: D,
    back: [W, A, "docs/a.md", V, "boards/o.board"],
    visits: [
      { path: D, at },
      { path: "docs/a.md", at },
      { path: W, at },
      { path: "boards/o.board", at },
      { path: A, at },
    ],
  });
  assert.equal(r.notation, "bpmn", "the notation is the opened model's");
  assert.equal(r.shows, D);
  assert.deepEqual(r.back, [W, A, V], "back: every modeler notation, no Markdown, no board");
  assert.deepEqual(
    r.visits.map((v) => v.path),
    [D, W, A],
    "visits: every modeler notation, no Markdown, no board",
  );
  // a move to another notation is kept, and reads back
  const moved = applyMove(r, { via: "open", path: V, at });
  assert.equal(moved.shows, V);
  assert.deepEqual(parseRecord(recordText(moved), posix), { ok: true, record: moved }, "the move reads back whole");
  // the notation is the opened model's: one that names another is corrupt
  assert.deepEqual(parseRecord(JSON.stringify({ ...base, notation: "dmn" }), posix), { ok: false, why: "corrupt" });
  assert.deepEqual(parseRecord(JSON.stringify({ ...base, notation: "wardley", shows: W }), posix), {
    ok: false,
    why: "corrupt",
  });
});

test("oneLine keeps a plain name and shows one with a line break, a separator, DEL or a C1 character as a JSON string on one line", () => {
  for (const plain of [
    "processes/order.bpmn",
    "/Users/ana/designIQ",
    "C:\\Users\\ana",
    'a "quoted" name',
    "caf\u00e9",
  ]) {
    assert.equal(oneLine(plain), plain, `${plain}: as it is`);
  }
  const cases: Array<[string, string]> = [
    ["a\nModeler id: mdl-AAAAAAAAAA. b", '"a\\nModeler id: mdl-AAAAAAAAAA. b"'],
    ["a\rb", '"a\\rb"'],
    ["a\u2028b", '"a\\u2028b"'],
    ["a\u2029b", '"a\\u2029b"'],
    ["a\u0085b", '"a\\u0085b"'],
    ["a\u007fb", '"a\\u007fb"'],
    ['a\tb "c"', '"a\\tb \\"c\\""'],
  ];
  for (const [name, shown] of cases) {
    assert.equal(oneLine(name), shown, JSON.stringify(name));
    assert.equal(JSON.parse(oneLine(name)), name, `${JSON.stringify(name)}: the JSON string reads back`);
    assert.doesNotMatch(oneLine(name), /[\p{Cc}\u2028\u2029]/u, `${JSON.stringify(name)}: one line`);
  }
});

test("stateLine: a folder that is gone says so in place of the Folder line and tells Claude not to pass it as root; one that could not be checked says that; a live folder keeps its Folder line", () => {
  const record = {
    ...newRecord({ id: "mdl-7KQ2ZX4WPA", root: ROOT, notation: "bpmn", path: A, at: NOW.toISOString() }),
  };
  const head = `mdl-7KQ2ZX4WPA (BPMN 2.0) shows ${A}, the model it was opened with just now; it may still be loading it.`;
  assert.equal(stateLine(stateRow(record), NOW), `${head} Folder: ${ROOT}`, "a live folder");
  const gone = stateRow(record, undefined, "gone");
  assert.equal(gone.folder, "gone", "the row says so");
  assert.equal(
    stateLine(gone, NOW),
    `${head} Its folder ${ROOT} no longer holds a designIQ content repository (renamed, moved or its designiq.yml ` +
      "removed), so do not pass it as root; ask the user where the model is now.",
    "gone",
  );
  const unreadable = stateRow(record, undefined, "unreadable");
  assert.equal(unreadable.folder, "unreadable");
  assert.equal(
    stateLine(unreadable, NOW),
    `${head} designIQ could not check its folder ${ROOT} just now.`,
    "unreadable",
  );
  assert.equal(stateRow(record).folder, undefined, "a live folder's row names no state");
});

test("applyMove moves the history by nextHistory and says when", () => {
  const at = NOW.toISOString();
  const later = new Date(NOW.getTime() + 1000).toISOString();
  const r = newRecord({ id: "mdl-7KQ2ZX4WPA", root: ROOT, notation: "bpmn", path: A, at });
  const moved = applyMove(r, { via: "open", path: B, at: later });
  assert.deepEqual(
    { shows: moved.shows, back: moved.back, reportedAt: moved.reportedAt, opened: moved.opened },
    { shows: B, back: [A], reportedAt: later, opened: A },
  );
  assert.deepEqual(moved.visits[0], { path: B, at: later });
  assert.equal(r.shows, A, "the record given is not changed");
});

test("recentPaths: this folder's visits of every modeler, newest first, unique, at most six; another folder never counts; the root case-folded on darwin, a path's spellings kept", () => {
  assert.equal(RECENT_MAX, 6);
  /** `min` minutes after NOW, as a record says it */
  const at = (min: number): string => new Date(NOW.getTime() + min * 60_000).toISOString();
  /** a record of `root` and `notation` whose visits (newest first) are `visits` */
  const rec = (id: string, root: string, notation: string, visits: Array<[string, number]>): ModelerRecord => {
    const [path, min] = visits[0]!;
    return {
      ...newRecord({ id, root, notation, path, at: at(min) }),
      visits: visits.map(([p, m]) => ({ path: p, at: at(m) })),
    };
  };
  const D1 = "processes/credit.dmn";
  const D2 = "processes/finance/limit.dmn";
  const W1 = "maps/tea.owm";
  const W2 = "maps/coffee.wmap";
  const records = [
    rec("mdl-AAAAAAAAAA", ROOT, "bpmn", [
      [B, 5],
      [A, 1],
    ]),
    rec("mdl-BBBBBBBBBB", ROOT, "dmn", [
      [D1, 4],
      [D2, 2],
    ]),
    // another folder: its visits never count, the newest of all included
    rec("mdl-CCCCCCCCCC", "/Users/ana/elsewhere", "bpmn", [[C, 9]]),
    rec("mdl-DDDDDDDDDD", ROOT, "wardley", [
      [W1, 8],
      [W2, 3],
    ]),
    rec("mdl-EEEEEEEEEE", ROOT, "bpmn", [
      [A, 7],
      [C, 0],
    ]),
  ];
  // across records by the time of each visit; A once, at its newest; every notation
  assert.deepEqual(recentPaths(records, ROOT, false), [W1, A, B, D1, W2, D2], "at most six");
  assert.deepEqual(recentPaths(records, ROOT, false, 10), [W1, A, B, D1, W2, D2, C], "C from this folder's own record");
  assert.deepEqual(recentPaths(records, ROOT, false, 2), [W1, A]);
  assert.deepEqual(recentPaths(records, "/Users/ana/elsewhere", false), [C], "the other folder: its own only");
  assert.deepEqual(recentPaths(records, "/Users/ana/none", false), [], "a folder no modeler showed: none");
  assert.deepEqual(recentPaths([], ROOT, false), []);
  // the same folder spelled in another case: one on APFS and NTFS (darwin, win32), two on Linux; a path spelled in
  // another case keeps its place, since a case-sensitive volume on macOS or Windows can hold both files: the
  // listing tells which file a spelling is (listWidgetFolder)
  const spelled = rec("mdl-FFFFFFFFFF", ROOT.toUpperCase(), "bpmn", [["processes/Order-to-Cash.bpmn", 10]]);
  assert.deepEqual(
    recentPaths([...records, spelled], ROOT, true),
    ["processes/Order-to-Cash.bpmn", W1, A, B, D1, W2],
    "case-folded: the folder counts, and each spelling of a path stays",
  );
  const twins = [
    rec("mdl-IIIIIIIIII", ROOT, "bpmn", [["processes/Order.bpmn", 2]]),
    rec("mdl-JJJJJJJJJJ", ROOT, "bpmn", [["processes/order.bpmn", 1]]),
  ];
  assert.deepEqual(
    recentPaths(twins, ROOT, true),
    ["processes/Order.bpmn", "processes/order.bpmn"],
    "two spellings, two paths: never folded into one",
  );
  assert.deepEqual(
    recentPaths([...records, spelled], ROOT, false),
    [W1, A, B, D1, W2, D2],
    "case-sensitive: another folder",
  );
  // a record of the same visit time keeps the order it was given in (the newest record first)
  const tie = [rec("mdl-GGGGGGGGGG", ROOT, "bpmn", [[A, 1]]), rec("mdl-HHHHHHHHHH", ROOT, "bpmn", [[B, 1]])];
  assert.deepEqual(recentPaths(tie, ROOT, false), [A, B]);
});

test("mint prunes: 90 days, 200 by mtime, never one changed within the hour (re-stat), temp files older than an hour, foreign names untouched", (t) => {
  assert.equal(MODELER_MAX_AGE_DAYS, 90);
  assert.equal(MODELERS_MAX, 200);
  assert.equal(PRUNE_SPARE_MS, 3_600_000);
  assert.equal(TEMP_MAX_AGE_MS, 3_600_000);
  const { dir, modelers } = store({ now: () => NOW });
  mkdirSync(dir, { recursive: true });
  const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
  const plant = (name: string, at: Date, text = planted(name.replace(/\.json$/, ""))): string => {
    writeFileSync(join(dir, name), text);
    touch(join(dir, name), at);
    return name;
  };
  // past 90 days: gone; just inside: kept
  const old = plant("mdl-OOOOOOOOOA.json", ago(91 * DAY));
  const oldCorrupt = plant("mdl-OOOOOOOOOB.json", ago(100 * DAY), "{not json");
  const inside = plant("mdl-OOOOOOOOOC.json", ago(89 * DAY));
  // temp files: past an hour gone, within it kept
  const staleTemp = plant(".mdl-OOOOOOOOOA.json.0b6f1c3e-0000-4000-8000-000000000001.tmp", ago(2 * 3600_000), "x");
  const liveTemp = plant(".mdl-OOOOOOOOOD.json.0b6f1c3e-0000-4000-8000-000000000002.tmp", ago(60_000), "x");
  // names designIQ does not write: never touched, however old (no two differ by letter case alone, which APFS and
  // NTFS keep as one file)
  const foreign = [
    "notes.txt",
    "mdl-aaaaaaaaaa.json",
    "MDL-BBBBBBBBBB.json",
    "mdl-AAAAAAAAAA.json.bak",
    ".mdl-x.tmp",
    "state.json",
  ].map((name) => plant(name, ago(400 * DAY), "kept"));
  // a record past 90 days by its first stat that the other process renames into place right before the removal
  const raced = plant("mdl-RRRRRRRRRA.json", ago(120 * DAY));
  const restat = racedStat(join(dir, raced), NOW);
  t.after(() => restat.restore());
  const id = modelers.mint({ root: ROOT, notation: "bpmn", path: A })!;
  restat.restore();
  const left = records(dir);
  assert.ok(left.includes(`${id}.json`), "the new record");
  assert.ok(!left.includes(old) && !left.includes(oldCorrupt), "past 90 days: removed, a corrupt one too");
  assert.ok(left.includes(inside), "89 days: kept");
  assert.ok(!left.includes(staleTemp), "a temp file past an hour: removed");
  assert.ok(left.includes(liveTemp), "a temp file within the hour: kept");
  for (const name of foreign) assert.ok(left.includes(name), `${name}: a foreign name stays`);
  assert.ok(left.includes(raced), "changed within the hour at its second stat: kept");
  assert.ok(restat.restatted(), "the record was stat'ed again before its removal");

  // above 200 records the oldest by mtime go, never one changed within the hour
  const { dir: full, modelers: crowded } = store({ now: () => NOW });
  mkdirSync(full, { recursive: true });
  const names = Array.from({ length: MODELERS_MAX + 5 }, (_, i) => {
    const name = `${mintModelerId(Uint8Array.from([i & 31, i >> 5, 9, 9, 9, 9, 9, 9, 9, 9]))}.json`;
    writeFileSync(join(full, name), planted(name.replace(/\.json$/, "")));
    // the first three changed within the hour, the rest from two hours on, older and older
    touch(join(full, name), i < 3 ? ago(60_000 * (i + 1)) : ago(2 * 3600_000 + i * 60_000));
    return name;
  });
  assert.equal(new Set(names).size, names.length, "fixture: distinct ids");
  const fresh = crowded.mint({ root: ROOT, notation: "bpmn", path: A })!;
  const kept = records(full);
  assert.equal(kept.length, MODELERS_MAX, "200 records");
  assert.ok(kept.includes(`${fresh}.json`), "the new one");
  for (const name of names.slice(0, 3)) assert.ok(kept.includes(name), `${name}: changed within the hour, kept`);
  for (const name of names.slice(-6)) assert.ok(!kept.includes(name), `${name}: among the oldest, removed`);
  assert.equal(crowded.count(), MODELERS_MAX);

  // an error while pruning is swallowed: the mint still answers
  const denied = fault(fs, "rmSync", () => "EPERM");
  t.after(() => denied.restore());
  plant("mdl-OOOOOOOOOE.json", ago(91 * DAY));
  const still = modelers.mint({ root: ROOT, notation: "bpmn", path: B });
  denied.restore();
  assert.ok(still !== undefined, "pruning that fails takes nothing from the mint");
  assert.ok(denied.calls() > 0, "fixture: a removal was tried");
});

/**
 * statSync, where its second call for `file` finds it changed just now: the other process renamed a fresh record
 * into place between the listing's stat and the removal's
 */
function racedStat(file: string, now: Date): { restore(): void; restatted(): boolean } {
  const original = fs.statSync;
  let seen = 0;
  const spy = mock.method(fs, "statSync", function (this: unknown, ...args: unknown[]) {
    if (args[0] === file && ++seen === 1) {
      const first = (original as (...a: unknown[]) => fs.Stats).apply(this, args);
      touch(file, now);
      return first;
    }
    return (original as (...a: unknown[]) => unknown).apply(this, args);
  } as never);
  syncBuiltinESMExports();
  return {
    restatted: () => seen >= 2,
    restore() {
      (spy as unknown as { mock: { restore(): void } }).mock.restore();
      syncBuiltinESMExports();
    },
  };
}

test("a folder that takes no file: no id, one log line, nothing thrown", (t) => {
  // a modelers folder below a plain file
  const plain = join(tempDir("designiq-modelers-"), "plain");
  writeFileSync(plain, "a file, not a folder\n");
  const lines: string[] = [];
  const blocked = fsModelers(join(plain, "modelers"), (line) => lines.push(line));
  assert.equal(blocked.mint({ root: ROOT, notation: "bpmn", path: A }), undefined, "no id");
  assert.equal(blocked.mint({ root: ROOT, notation: "bpmn", path: B }), undefined, "again none");
  assert.equal(blocked.count(), 0);
  assert.deepEqual(blocked.latest(5), []);
  assert.equal(blocked.get("mdl-AAAAAAAAAA"), undefined);
  assert.equal(lines.length, 1, "one line per process");
  assert.match(
    lines[0]!,
    /^modeler records in .*plain[/\\]modelers not written \(E[A-Z]+\); modelers remember nothing until they can be$/,
  );
  // a disk that refuses the write (full, read-only): the same, and no temp file left
  const { dir, modelers, lines: full } = store();
  mkdirSync(dir, { recursive: true });
  const refused = fault(fs, "writeFileSync", () => "ENOSPC");
  t.after(() => refused.restore());
  assert.equal(modelers.mint({ root: ROOT, notation: "bpmn", path: A }), undefined);
  refused.restore();
  assert.match(full[0] ?? "", /not written \(ENOSPC\)/);
  assert.deepEqual(records(dir), [], "no file, no temp file");
  // a move that cannot be written answers no record and leaves the one on disk
  const id = modelers.mint({ root: ROOT, notation: "bpmn", path: A })!;
  const renameRefused = fault(fs, "renameSync", () => "EACCES");
  t.after(() => renameRefused.restore());
  assert.equal(modelers.moved(id, { path: B, via: "open" }), undefined);
  renameRefused.restore();
  assert.equal(modelers.get(id)?.shows, A, "the record as it was");
  assert.deepEqual(records(dir), [`${id}.json`], "no temp file left");
  assert.equal(full.length, 1, "still one line for this adapter");
});

test("a record that cannot be read just now is busy for lookup, not unknown; a held read is retried on win32", (t) => {
  const { dir, modelers, lines } = store({ platform: "linux" });
  const id = modelers.mint({ root: ROOT, notation: "bpmn", path: A })!;
  const file = join(dir, `${id}.json`);
  /** readFileSync of the record fails with `code` for its first `times` calls */
  const failing = (code: string, times = Infinity) => {
    let n = 0;
    return fault(fs, "readFileSync", (_, args) => (args[0] === file && ++n <= times ? code : undefined));
  };
  // too many files open in this process, or a device busy: a moment, not a record that is gone
  for (const code of ["EBUSY", "EMFILE", "ENFILE", "EAGAIN"]) {
    const f = failing(code);
    t.after(() => f.restore());
    assert.equal(modelers.lookup(id), "busy", `${code}: busy`);
    assert.equal(modelers.get(id), undefined, `${code}: get still answers no record`);
    assert.equal(modelers.moved(id, { path: B, via: "open" }), undefined, `${code}: no move`);
    f.restore();
    assert.equal((modelers.lookup(id) as ModelerRecord | undefined)?.shows, A, `${code}: the record as it was`);
  }
  assert.equal(lines.length, 0, "a moment is no record left as it is: nothing logged");
  // on POSIX a refused read is this user's file mode: unknown, as before
  for (const code of ["EACCES", "EPERM"]) {
    const f = failing(code);
    t.after(() => f.restore());
    assert.equal(modelers.lookup(id), undefined, `${code} on linux: unknown`);
    f.restore();
  }
  assert.equal(modelers.lookup("mdl-ZZZZZZZZZZ"), undefined, "no record: unknown");
  assert.equal(modelers.lookup("../state"), undefined, "no modeler id: unknown");
  // on win32 another program holding the record refuses a read with EPERM, EACCES or EBUSY for a moment
  const win = fsModelers(dir, (line) => lines.push(line), { platform: "win32" });
  const twice = failing("EPERM", 2);
  t.after(() => twice.restore());
  assert.equal((win.lookup(id) as ModelerRecord | undefined)?.shows, A, "win32: read on the third try");
  twice.restore();
  const held = failing("EACCES", 2);
  t.after(() => held.restore());
  assert.equal(win.moved(id, { path: B, via: "open" })?.shows, B, "win32: a held record still moves");
  held.restore();
  assert.equal(modelers.get(id)?.shows, B);
  assert.equal(lines.length, 1, "one line, for the POSIX refusal");
  assert.match(lines[0]!, /unreadable \(EACCES\); it is left as it is/);
});

test("on win32 no mode is set and a held rename is retried", (t) => {
  const { dir, modelers, lines } = store({ platform: "win32" });
  const made = fault(fs, "mkdirSync", () => undefined);
  const written = fault(fs, "writeFileSync", () => undefined);
  const chmod = fault(fs, "chmodSync", () => undefined);
  const held = fault(fs, "renameSync", (n) => (n <= 2 ? "EPERM" : undefined));
  t.after(() => [made, written, chmod, held].forEach((f) => f.restore()));
  const id = modelers.mint({ root: ROOT, notation: "bpmn", path: A });
  [made, written, chmod, held].forEach((f) => f.restore());
  assert.ok(id !== undefined, "minted");
  assert.equal(held.calls(), 3, "two refused, the third done");
  assert.equal(chmod.calls(), 0, "no chmod");
  for (const args of [...made.args(), ...written.args()]) {
    const options = args.find((a) => typeof a === "object" && a !== null && !Buffer.isBuffer(a)) as
      { mode?: unknown } | undefined;
    assert.equal(options?.mode, undefined, "no mode on win32");
  }
  assert.deepEqual(records(dir), [`${id}.json`], "no temp file left");
  assert.deepEqual(lines, []);
  // elsewhere a refused rename is one log line and no id
  const { modelers: posixModelers, lines: posixLines, dir: posixDir } = store({ platform: "linux" });
  const refused = fault(fs, "renameSync", () => "EPERM");
  t.after(() => refused.restore());
  assert.equal(posixModelers.mint({ root: ROOT, notation: "bpmn", path: A }), undefined);
  refused.restore();
  assert.equal(refused.calls(), 1);
  assert.match(posixLines[0] ?? "", /not written \(EPERM\)/);
  assert.deepEqual(records(posixDir), [], "no temp file left");
});

test("two forked contenders move one record 200 times: every read parses, the last writer wins", async (t) => {
  const { dir, modelers } = store();
  const id = modelers.mint({ root: ROOT, notation: "bpmn", path: A })!;
  const contenders = await startContenders(2);
  t.after(() => contenders.stop());
  for (let round = 0; round < 200; round++) {
    const paths = [`p/one-${round}.bpmn`, `p/two-${round}.bpmn`];
    const reports = await contenders.round(
      paths.map((path) => ({ kind: "modeler-move", round, dir, id, path }) as const),
    );
    for (const [i, r] of reports.entries()) {
      assert.ok(r.kind === "modeler-move" && r.shows === paths[i], `round ${round}: contender ${i} read and moved`);
    }
    const now = modelers.get(id);
    assert.ok(now !== undefined, `round ${round}: the record parses`);
    assert.ok(paths.includes(now.shows), `round ${round}: one of the two moves is the last`);
    assert.ok(!now.back.includes(now.shows), `round ${round}: shows is never in back`);
  }
  assert.deepEqual(records(dir), [`${id}.json`], "no temp file left");
});
