/**
 * The .mcpb's pack (scripts/build-files.ts: packStage, zipTime; scripts/build-mcpb.ts
 * packs its staging folder with them): the same staging folder gives the same bytes,
 * whatever its files' times, modes and the order they were written in, so one release
 * tag gives one sha256. The entries are sorted, each a regular file with mode 0644, all
 * with one time: 1980-01-01 00:00 without SOURCE_DATE_EPOCH, else that moment in UTC (the
 * release sets it to the tag commit's time). mcpb's own unpacker reads the archive back.
 * @anthropic-ai/mcpb's packExtension stamps the current time and the disk's modes instead.
 */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { filesBelow, packStage, zipTime } from "../scripts/build-files.ts";
import { tempDir } from "./temp-dir.ts";

const FILES: Record<string, string> = {
  "manifest.json": '{"name":"design-iq-local"}\n',
  "icon.png": "png bytes",
  "server/index.js": "module.exports = 1;\n",
  "server/package.json": '{"type":"commonjs"}\n',
  "server/widgets/mcp-app.html": "<!doctype html>\n".repeat(200),
  "server/widgets/mcp-app-dmn.html": "<!doctype html>\n",
  "server/engine-worker.js": "// worker\n",
};

/** a staging folder with FILES, written in the given order */
function stage(order: readonly string[]): string {
  const dir = tempDir("designiq-mcpb-pack-");
  for (const name of order) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), FILES[name]!);
  }
  return dir;
}

interface Entry {
  name: string;
  /** the "version made by" byte: 3 is Unix */
  os: number;
  /** the upper half of the external attributes: file type and mode */
  mode: number;
  /** the DOS date and time of the central directory and of the local header */
  time: [number, number];
  local: [number, number];
}

/** the central directory, read the way mcpb's unpacker reads it (from the end record) */
function entries(zip: Uint8Array): Entry[] {
  const b = Buffer.from(zip);
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, "an end of central directory record");
  assert.equal(b.readUInt16LE(eocd + 20), 0, "no archive comment");
  const count = b.readUInt16LE(eocd + 10);
  let at = b.readUInt32LE(eocd + 16);
  const out: Entry[] = [];
  for (let i = 0; i < count; i++) {
    assert.equal(b.readUInt32LE(at), 0x02014b50, "a central directory header");
    const nameLength = b.readUInt16LE(at + 28);
    const local = b.readUInt32LE(at + 42);
    out.push({
      name: b.toString("utf8", at + 46, at + 46 + nameLength),
      os: b.readUInt8(at + 5),
      mode: b.readUInt32LE(at + 38) >>> 16,
      time: [b.readUInt16LE(at + 14), b.readUInt16LE(at + 12)],
      local: [b.readUInt16LE(local + 12), b.readUInt16LE(local + 10)],
    });
    at += 46 + nameLength + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return out;
}

/** a DOS date and time (2-second steps) as the moment's fields */
const dos = ([date, time]: [number, number]): string =>
  `${(date >> 9) + 1980}-${String((date >> 5) & 15).padStart(2, "0")}-${String(date & 31).padStart(2, "0")} ` +
  `${String(time >> 11).padStart(2, "0")}:${String((time >> 5) & 63).padStart(2, "0")}:` +
  `${String((time & 31) * 2).padStart(2, "0")}`;

test("packing one staging folder twice gives the same bytes, whatever the files' times, modes and order", () => {
  const names = Object.keys(FILES);
  const a = stage(names);
  const first = packStage(a, zipTime(undefined));
  // the same folder later, its files touched and one made executable
  const later = new Date(Date.now() + 3_600_000);
  for (const name of names) utimesSync(join(a, name), later, later);
  chmodSync(join(a, "server/index.js"), 0o755);
  assert.ok(Buffer.from(packStage(a, zipTime(undefined))).equals(Buffer.from(first)), "the same folder, packed again");
  // another folder with the same files, written in the opposite order
  const b = stage([...names].reverse());
  assert.ok(Buffer.from(packStage(b, zipTime(undefined))).equals(Buffer.from(first)), "a copy written backwards");
});

test("the entries are sorted, Unix regular files with mode 0644, and mcpb's unpacker reads them back", async () => {
  const dir = stage(Object.keys(FILES));
  chmodSync(join(dir, "server/index.js"), 0o755);
  const zip = packStage(dir, zipTime(undefined));
  const listed = entries(zip);
  const names = listed.map((e) => e.name);
  assert.deepEqual(names, [...names].sort(), "sorted");
  assert.deepEqual(names, filesBelow(dir), "every file of the folder, nothing else (no folder entries)");
  for (const e of listed) {
    assert.equal(e.os, 3, `${e.name}: made on Unix`);
    assert.equal(e.mode, 0o100644, `${e.name}: a regular file, mode 0644`);
  }

  const file = join(tempDir("designiq-mcpb-pack-out-"), "design-iq-local.mcpb");
  writeFileSync(file, zip);
  const out = tempDir("designiq-mcpb-unpacked-");
  const { unpackExtension } = await import("@anthropic-ai/mcpb");
  assert.equal(await unpackExtension({ mcpbPath: file, outputDir: out, silent: true }), true, "mcpb unpacks it");
  assert.deepEqual(filesBelow(out), filesBelow(dir), "the same files");
  for (const name of filesBelow(dir)) {
    assert.ok(readFileSync(join(out, name)).equals(readFileSync(join(dir, name))), `${name}: the same bytes`);
  }
});

test("one time on every entry: 1980-01-01 00:00 by default, SOURCE_DATE_EPOCH's moment in UTC when it is set", () => {
  const dir = stage(Object.keys(FILES));
  const times = (zip: Uint8Array): string[] => [...new Set(entries(zip).flatMap((e) => [dos(e.time), dos(e.local)]))];
  assert.deepEqual(times(packStage(dir, zipTime(undefined))), ["1980-01-01 00:00:00"]);
  assert.deepEqual(times(packStage(dir, zipTime(""))), ["1980-01-01 00:00:00"], "an empty value counts as unset");
  // 2026-12-05 17:42:38 UTC, a tag commit's time (%ct)
  assert.deepEqual(times(packStage(dir, zipTime("1796492558"))), ["2026-12-05 17:42:38"]);
  for (const bad of ["soon", "-1", "1.5", "0", "4102444800"]) {
    assert.throws(() => zipTime(bad), /SOURCE_DATE_EPOCH/, `SOURCE_DATE_EPOCH=${bad} is refused`);
  }
});

test("a moment this machine's zone skips is refused, never shifted: a whole hour or half of one", () => {
  const at = (y: number, mo: number, d: number, h: number, mi: number): string =>
    String(Date.UTC(y, mo, d, h, mi) / 1000);
  const fields = (date: Date): number[] => [date.getHours(), date.getMinutes()];
  const zone = process.env.TZ;
  try {
    // Lord Howe Island moves its clocks from 02:00 to 02:30 on 2026-10-04
    process.env.TZ = "Australia/Lord_Howe";
    assert.throws(() => zipTime(at(2026, 9, 4, 2, 15)), /no local time in this machine's zone/, "02:15 does not exist");
    assert.deepEqual(fields(zipTime(at(2026, 9, 4, 2, 45))), [2, 45], "02:45 does");
    // Berlin moves them from 02:00 to 03:00 on 2026-03-29
    process.env.TZ = "Europe/Berlin";
    assert.throws(
      () => zipTime(at(2026, 2, 29, 2, 30)),
      /no local time in this machine's zone/,
      "02:30 does not exist",
    );
    process.env.TZ = "UTC";
    assert.deepEqual(fields(zipTime(at(2026, 9, 4, 2, 15))), [2, 15], "in UTC every moment has its fields");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
