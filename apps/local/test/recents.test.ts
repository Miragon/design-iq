/**
 * The recent designIQ folders on disk (src/adapters/fs/recents.ts,
 * docs/local-designiq-design.md#the-designiq-workspace-and-recent-folders): newest
 * first, at most eight, paths only, a folder whose designiq.yml is gone dropped by a
 * stat, a corrupt or unreadable file read as empty with one log line, the file 0600
 * in a 0700 folder on POSIX.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fsRecents, RECENTS_MAX } from "../src/adapters/fs/recents.ts";
import { tempDir } from "./temp-dir.ts";

/** a content repository below a fresh temp folder */
function repo(name: string): string {
  const root = join(tempDir("designiq-recent-"), name);
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "designiq.yml"), "models: .\n");
  return root;
}

/** a state file in a folder that does not exist yet, and the log lines the adapter wrote */
function store(): { file: string; lines: string[]; recents: ReturnType<typeof fsRecents> } {
  const file = join(tempDir("designiq-state-"), "nested", "designIQ", "state.json");
  const lines: string[] = [];
  return { file, lines, recents: fsRecents(file, (line) => lines.push(line)) };
}

test("newest first, at most eight, a folder used again moves to the front", () => {
  const { file, recents } = store();
  assert.equal(recents.file, file);
  assert.deepEqual(recents.list(), [], "no file yet: no recent folders");
  const roots = Array.from({ length: RECENTS_MAX + 2 }, (_, i) => repo(`r${i}`));
  for (const root of roots) recents.remember(root);
  assert.equal(RECENTS_MAX, 8);
  assert.deepEqual(recents.list(), roots.slice(2).reverse(), "the eight newest, newest first");
  recents.remember(roots[4]!);
  assert.deepEqual(recents.list()[0], roots[4], "used again: first");
  assert.equal(recents.list().length, RECENTS_MAX, "once each");
  recents.forget(roots[4]!);
  assert.ok(!recents.list().includes(roots[4]!), "forget removes it");
});

test("a folder whose designiq.yml is gone is dropped; a stat decides", () => {
  const { recents } = store();
  const kept = repo("kept");
  const gone = repo("gone");
  recents.remember(kept);
  recents.remember(gone);
  rmSync(join(gone, "designiq.yml"));
  assert.deepEqual(recents.list(), [kept]);
  // a legacy bpmiq.yml counts as a content repository as well
  writeFileSync(join(gone, "bpmiq.yml"), "processes: .\n");
  assert.deepEqual(recents.list(), [gone, kept]);
});

test("the file holds paths and times only: version 1, folders of {path, lastUsed}", () => {
  const { file, recents } = store();
  const root = repo("only-paths");
  writeFileSync(join(root, "secret.bpmn"), "<bpmn:definitions>never in the state file</bpmn:definitions>\n");
  recents.remember(root);
  const text = readFileSync(file, "utf8");
  const parsed = JSON.parse(text) as { version: number; folders: Array<Record<string, unknown>> };
  assert.deepEqual(Object.keys(parsed).sort(), ["folders", "version"]);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.folders.length, 1);
  assert.deepEqual(Object.keys(parsed.folders[0]!).sort(), ["lastUsed", "path"]);
  assert.equal(parsed.folders[0]!.path, root);
  assert.ok(!Number.isNaN(Date.parse(String(parsed.folders[0]!.lastUsed))), "lastUsed is a time");
  assert.ok(!text.includes("bpmn:definitions"), "no file text");
});

test(
  "POSIX: the file is 0600 in a 0700 folder",
  { skip: process.platform === "win32" ? "Windows keeps no POSIX modes; the profile's ACL guards the file" : false },
  () => {
    const { file, recents } = store();
    recents.remember(repo("mode"));
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(join(file, "..")).mode & 0o777, 0o700);
  },
);

test("a corrupt or unreadable file reads as empty, with one log line, and the next write replaces it", () => {
  const { file, lines, recents } = store();
  mkdirSync(join(file, ".."), { recursive: true });
  for (const corrupt of ["{not json", "[]", '{"version":2,"folders":[]}', '{"version":1,"folders":{}}']) {
    writeFileSync(file, corrupt);
    assert.deepEqual(recents.list(), [], `${corrupt}: empty`);
  }
  assert.equal(lines.length, 1, "one log line, however often it is read");
  assert.match(lines[0]!, /state file .* is not designIQ's format/);
  assert.ok(!lines[0]!.includes("not json"), "the log names no file text");
  const root = repo("after-corrupt");
  recents.remember(root);
  assert.deepEqual(recents.list(), [root], "the next write replaces it");

  // entries that are no absolute path are skipped, the rest read
  const other = repo("other");
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      folders: [{ path: "relative/x", lastUsed: "" }, { path: 7 }, { path: other, lastUsed: "2026-12-05T00:00:00Z" }],
    }),
  );
  assert.deepEqual(recents.list(), [other]);

  // a folder where the file should be: unreadable
  const dirLines: string[] = [];
  const dirFile = join(tempDir("designiq-state-"), "state.json");
  mkdirSync(dirFile);
  const unreadable = fsRecents(dirFile, (line) => dirLines.push(line));
  assert.deepEqual(unreadable.list(), []);
  assert.equal(dirLines.length, 1);
  assert.match(dirLines[0]!, /state file .* unreadable \(EISDIR\)/);
  unreadable.remember(root);
  assert.equal(dirLines.length, 2, "a write that fails is one line too, never a throw");
  assert.match(dirLines[1]!, /state file .* not written/);

  // a file far larger than eight paths: not read
  const bigLines: string[] = [];
  const bigFile = join(tempDir("designiq-state-"), "state.json");
  writeFileSync(bigFile, `{"version":1,"folders":[],"pad":"${"x".repeat(200_000)}"}`);
  assert.deepEqual(fsRecents(bigFile, (line) => bigLines.push(line)).list(), []);
  assert.match(bigLines[0] ?? "", /state file .* is not designIQ's format/);
});
