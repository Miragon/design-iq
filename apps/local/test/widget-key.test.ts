/**
 * The widget key (src/adapters/fs/widget-key.ts, docs/local-designiq-design.md#widget-key):
 * 32 random bytes in a file of mode 0600 whatever the umask, kept across starts of
 * one version, rotated by a new version and by rotate-key, a key for this process
 * only where the folder takes no file, one key for two processes that start at
 * once, and a comparison in constant time. Keys are compared with assert.ok, so a
 * failure never prints one.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs, { chmodSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  KEY_FILE_NAME,
  keyMatches,
  keyRotated,
  loadWidgetKey,
  rotateWidgetKey,
  widgetKeyGuard,
} from "../src/adapters/fs/widget-key.ts";
import { startContenders } from "./contenders.ts";
import { fault } from "./fs-fault.ts";
import { tempDir } from "./temp-dir.ts";

/** the tests of the key file's mode 0600 and of a folder made read-only by its mode: Windows keeps no POSIX modes
 *  (chmod there only sets the read-only attribute, which a folder does not hold a new file back with) */
const POSIX_MODES =
  process.platform === "win32" ? "Windows keeps no POSIX modes; the profile's ACL guards the key" : false;

const digest = (key: string): string => createHash("sha256").update(key).digest("hex");

/** the key the file holds */
function fileKey(dir: string): string {
  return readFileSync(join(dir, KEY_FILE_NAME), "utf8").split(" ")[0] ?? "";
}

test("a new key is 32 random bytes in a file of mode 0600, even under umask 0", { skip: POSIX_MODES }, async () => {
  const dir = tempDir("designiq-key-");
  const before = process.umask(0);
  let key;
  try {
    key = await loadWidgetKey(dir, "5.18.1");
  } finally {
    process.umask(before);
  }
  assert.match(key.key, /^[0-9a-f]{64}$/);
  assert.equal(statSync(join(dir, KEY_FILE_NAME)).mode & 0o777, 0o600);
  assert.ok(fileKey(dir) === key.key, "the file holds the key");
  assert.ok(!key.source.includes(key.key), "the source names no key");
  assert.deepEqual(readdirSync(dir), [KEY_FILE_NAME], "no temp file left");
});

test("the key is kept across starts of one version and rotated by a new version or rotate-key", async () => {
  const dir = tempDir("designiq-key-");
  const first = await loadWidgetKey(dir, "5.18.1");
  const again = await loadWidgetKey(dir, "5.18.1");
  assert.ok(again.key === first.key, "kept across a restart");
  assert.match(again.source, /^kept in /);
  const upgraded = await loadWidgetKey(dir, "5.19.0");
  assert.ok(upgraded.key !== first.key, "a new version rotates the key");
  const rotated = await rotateWidgetKey(dir, "5.19.0");
  assert.ok(rotated.key !== upgraded.key, "rotate-key rotates the key");
  assert.ok(fileKey(dir) === rotated.key);
  assert.deepEqual(readdirSync(dir), [KEY_FILE_NAME], "the old keys are removed");
});

test(
  "a key file that holds no key is replaced; one copied with looser bits goes back to 0600",
  { skip: POSIX_MODES },
  async () => {
    const dir = tempDir("designiq-key-");
    writeFileSync(join(dir, KEY_FILE_NAME), "garbage\n", { mode: 0o644 });
    const key = await loadWidgetKey(dir, "5.18.1");
    assert.ok(fileKey(dir) === key.key);
    chmodSync(join(dir, KEY_FILE_NAME), 0o644);
    const kept = await loadWidgetKey(dir, "5.18.1");
    assert.ok(kept.key === key.key);
    assert.equal(statSync(join(dir, KEY_FILE_NAME)).mode & 0o777, 0o600);
  },
);

test(
  "a folder that takes no new file gives a key for this process only, and keeps one it has",
  { skip: POSIX_MODES },
  async (t) => {
    const dir = tempDir("designiq-key-");
    chmodSync(dir, 0o500);
    t.after(() => chmodSync(dir, 0o700));
    const a = await loadWidgetKey(dir, "5.18.1");
    const b = await loadWidgetKey(dir, "5.18.1");
    assert.match(a.key, /^[0-9a-f]{64}$/);
    assert.match(a.source, /^this process only/);
    assert.ok(a.key !== b.key, "nothing was kept");
    // a key written before the folder became read-only is still used
    const kept = tempDir("designiq-key-");
    const written = await loadWidgetKey(kept, "5.18.1");
    chmodSync(kept, 0o500);
    t.after(() => chmodSync(kept, 0o700));
    assert.ok((await loadWidgetKey(kept, "5.18.1")).key === written.key);
  },
);

test("keyMatches: the key matches, anything else does not, a non-string included", async () => {
  const { key } = await loadWidgetKey(tempDir("designiq-key-"), "5.18.1");
  assert.ok(keyMatches(key, key));
  assert.ok(!keyMatches(`${key.slice(0, 63)}${key.endsWith("0") ? "1" : "0"}`, key), "the last digit changed");
  assert.ok(!keyMatches(key.slice(0, 32), key), "a prefix");
  assert.ok(!keyMatches(`${key}0`, key), "a longer string");
  assert.ok(!keyMatches(key.toUpperCase(), key), "another spelling");
  assert.ok(!keyMatches("", key));
  for (const value of [undefined, null, 42, { key }, [key]]) assert.ok(!keyMatches(value, key));
});

test("two processes that start at once agree on one key", async (t) => {
  const contenders = await startContenders(2);
  t.after(() => contenders.stop());
  for (let round = 0; round < 10; round++) {
    const dir = tempDir("designiq-key-");
    // even rounds: no file yet; odd rounds: an old version's key to rotate
    if (round % 2 === 1) writeFileSync(join(dir, KEY_FILE_NAME), `${"a".repeat(64)} 5.0.0\n`, { mode: 0o600 });
    const task = { kind: "widget-key", round, dir, version: "5.18.1" } as const;
    const reports = await contenders.round([task, task]);
    const digests = reports.map((r) => (r.kind === "widget-key" ? r.digest : ""));
    assert.equal(new Set(digests).size, 1, `round ${round}: one key`);
    assert.equal(digests[0], digest(fileKey(dir)), `round ${round}: the file's key`);
    assert.deepEqual(readdirSync(dir), [KEY_FILE_NAME], `round ${round}: leftovers`);
  }
});

test("a running server learns that rotate-key wrote another key; a key file gone or cut short revokes nothing", async () => {
  const dir = tempDir("designiq-key-");
  const started = await loadWidgetKey(dir, "5.18.1");
  const rotated = keyRotated(dir, started.key);
  assert.equal(rotated(), false, "the key it started with is current");
  assert.equal(rotated(), false, "asked again, unchanged");
  await rotateWidgetKey(dir, "5.18.1");
  assert.equal(rotated(), true, "rotate-key revokes the key of the running server");

  const kept = tempDir("designiq-key-");
  const key = await loadWidgetKey(kept, "5.18.1");
  const check = keyRotated(kept, key.key);
  writeFileSync(join(kept, KEY_FILE_NAME), "garbage\n");
  assert.equal(check(), false, "a file that holds no key");
  rmSync(join(kept, KEY_FILE_NAME));
  assert.equal(check(), false, "a file that is gone");
});

// ── Windows (docs/local-designiq-design.md#widget-key) ──

test("on Windows the key file is never chmod-ed: the user profile's access rights guard it, as whereami says", async (t) => {
  const chmod = fault(fs, "chmodSync", () => undefined);
  t.after(() => chmod.restore());
  const dir = tempDir("designiq-key-");
  const made = await loadWidgetKey(dir, "5.18.1", { platform: "win32" });
  assert.match(made.source, /^created /);
  // a key file copied with other bits stays as it is: there chmod only sets the read-only attribute
  writeFileSync(join(dir, KEY_FILE_NAME), `${made.key} 5.18.1\n`, { mode: 0o644 });
  const kept = await loadWidgetKey(dir, "5.18.1", { platform: "win32" });
  assert.ok(kept.key === made.key, "kept");
  chmod.restore();
  assert.equal(chmod.calls(), 0, "no chmod on win32");
  // elsewhere both still happen: the temp file's mode past the umask, and a looser file back to 0600
  const posix = fault(fs, "chmodSync", () => undefined);
  t.after(() => posix.restore());
  await loadWidgetKey(tempDir("designiq-key-"), "5.18.1", { platform: "linux" });
  posix.restore();
  assert.equal(posix.calls(), 1, "the temp file's 0600 on POSIX");
  assert.equal(widgetKeyGuard("win32"), "the user profile's access rights guard it (Windows keeps no file mode 0600)");
  for (const platform of ["darwin", "linux"]) assert.equal(widgetKeyGuard(platform), undefined, platform);
});

test("on Windows a rename of the key file another program refuses is tried again", async (t) => {
  const dir = tempDir("designiq-key-");
  const held = fault(fs, "renameSync", (n) => (n <= 2 ? "EPERM" : undefined));
  t.after(() => held.restore());
  const key = await loadWidgetKey(dir, "5.18.1", { platform: "win32" });
  held.restore();
  assert.equal(held.calls(), 3, "two refused, the third done");
  assert.match(key.source, /^created /, "kept in the file");
  assert.ok(fileKey(dir) === key.key);
  assert.deepEqual(readdirSync(dir), [KEY_FILE_NAME], "no temp file left");
  // elsewhere a refused rename is no busy file: the key lives as long as the process
  const other = tempDir("designiq-key-");
  const refused = fault(fs, "renameSync", () => "EPERM");
  t.after(() => refused.restore());
  const once = await loadWidgetKey(other, "5.18.1", { platform: "linux" });
  refused.restore();
  assert.equal(refused.calls(), 1);
  assert.match(once.source, /^this process only, .* is not usable \(EPERM\)$/);
});
