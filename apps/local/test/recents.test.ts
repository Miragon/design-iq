/**
 * The recent designIQ folders on disk (src/adapters/fs/recents.ts,
 * docs/local-designiq-design.md#the-designiq-workspace-and-recent-folders): newest
 * first, at most eight, paths only, a folder whose designiq.yml is gone dropped by a
 * stat, a corrupt file read as empty with one log line and replaced by the next
 * write, a file it could not read or a newer designIQ wrote never written over, the
 * file 0600 in a 0700 folder on POSIX.
 */
import assert from "node:assert/strict";
import fs, { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fsRecents, RECENTS_MAX } from "../src/adapters/fs/recents.ts";
import { fault } from "./fs-fault.ts";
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

test("a rewrite keeps a lastUsed only as a time, never other text a file carried", () => {
  const { file, recents } = store();
  mkdirSync(join(file, ".."), { recursive: true });
  const timed = repo("timed");
  const texted = repo("texted");
  const words = "anything at all, carried forward";
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      folders: [
        { path: timed, lastUsed: "2026-12-05T10:00:00.000Z" },
        { path: texted, lastUsed: words },
      ],
    }),
  );
  recents.remember(repo("new"));
  const kept = JSON.parse(readFileSync(file, "utf8")) as { folders: Array<{ path: string; lastUsed: string }> };
  assert.deepEqual(
    kept.folders.slice(1),
    [
      { path: timed, lastUsed: "2026-12-05T10:00:00.000Z" },
      { path: texted, lastUsed: "" },
    ],
    "a time stays, other text goes",
  );
  assert.ok(!readFileSync(file, "utf8").includes(words));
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

test("a corrupt file reads as empty, with one log line, and the next write replaces it", () => {
  const { file, lines, recents } = store();
  mkdirSync(join(file, ".."), { recursive: true });
  for (const corrupt of ["{not json", "[]", '{"folders":[]}', '{"version":1,"folders":{}}']) {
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

  // a state folder below a plain file: no file there, and a write that fails is one line, never a throw
  const failLines: string[] = [];
  const plain = join(tempDir("designiq-state-"), "plain");
  writeFileSync(plain, "a file, not a folder\n");
  const failing = fsRecents(join(plain, "designIQ", "state.json"), (line) => failLines.push(line));
  assert.deepEqual(failing.list(), []);
  assert.equal(failLines.length, 0, "no file yet: nothing to say");
  failing.remember(root);
  assert.equal(failLines.length, 1, "a write that fails is one line");
  assert.match(failLines[0]!, /state file .* not written/);
});

test("a file designIQ could not read, or one a newer designIQ wrote, reads as empty and is never written over", () => {
  const root = repo("kept-out");
  // a folder where the file should be: unreadable, left as it is
  const dirLines: string[] = [];
  const dirFile = join(tempDir("designiq-state-"), "state.json");
  mkdirSync(dirFile);
  const unreadable = fsRecents(dirFile, (line) => dirLines.push(line));
  assert.deepEqual(unreadable.list(), []);
  unreadable.remember(root);
  unreadable.forget(root);
  assert.equal(dirLines.length, 1, "one line");
  assert.match(dirLines[0]!, /state file .* unreadable \(EISDIR\); no recent folders, and it is left as it is/);
  assert.ok(statSync(dirFile).isDirectory(), "nothing written");

  // a later version of the file (a newer plugin beside an older .mcpb): read as empty, kept byte for byte
  const { file, lines, recents } = store();
  mkdirSync(join(file, ".."), { recursive: true });
  const newer = `${JSON.stringify({ version: 2, folders: [{ path: repo("v2"), lastUsed: "x" }], other: true })}\n`;
  writeFileSync(file, newer);
  assert.deepEqual(recents.list(), []);
  recents.remember(root);
  assert.equal(readFileSync(file, "utf8"), newer, "a newer designIQ's file stays as it is");
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /state file .* was written by a newer designIQ \(version 2\)/);

  // a file far larger than eight paths: not read, not replaced
  const bigLines: string[] = [];
  const bigFile = join(tempDir("designiq-state-"), "state.json");
  const big = `{"version":1,"folders":[],"pad":"${"x".repeat(200_000)}"}`;
  writeFileSync(bigFile, big);
  const large = fsRecents(bigFile, (line) => bigLines.push(line));
  assert.deepEqual(large.list(), []);
  large.remember(root);
  assert.equal(readFileSync(bigFile, "utf8"), big, "kept");
  assert.match(bigLines[0] ?? "", /state file .* is larger than designIQ writes/);
});

test(
  "POSIX: a file this user may not read keeps its recent folders",
  {
    skip:
      process.platform === "win32" || process.getuid?.() === 0
        ? "file modes do not keep this user out (Windows, root)"
        : false,
  },
  () => {
    const { file, lines, recents } = store();
    const a = repo("a");
    const b = repo("b");
    recents.remember(a);
    recents.remember(b);
    chmodSync(file, 0o000);
    try {
      fsRecents(file, (line) => lines.push(line)).remember(repo("c"));
    } finally {
      chmodSync(file, 0o600);
    }
    assert.deepEqual(recents.list(), [b, a], "the list a read could not see is kept whole");
    assert.match(lines[0] ?? "", /state file .* unreadable \(EACCES\)/);
  },
);

test("on Windows a rename of the state file another program refuses is tried again", (t) => {
  const file = join(tempDir("designiq-state-"), "designIQ", "state.json");
  const lines: string[] = [];
  const root = repo("held");
  const held = fault(fs, "renameSync", (n) => (n <= 2 ? "EBUSY" : undefined));
  t.after(() => held.restore());
  fsRecents(file, (line) => lines.push(line), { platform: "win32" }).remember(root);
  held.restore();
  assert.equal(held.calls(), 3, "two refused, the third done");
  assert.equal(lines.length, 0, "written, nothing to log");
  assert.deepEqual(fsRecents(file, () => undefined).list(), [root]);
  assert.deepEqual(readdirSync(join(file, "..")), ["state.json"], "no temp file left");
  // elsewhere one refusal leaves the list as it was, with one log line
  const refused = fault(fs, "renameSync", () => "EBUSY");
  t.after(() => refused.restore());
  fsRecents(file, (line) => lines.push(line), { platform: "linux" }).remember(repo("other"));
  refused.restore();
  assert.equal(refused.calls(), 1);
  assert.match(lines[0] ?? "", /state file .* not written \(EBUSY\)/);
  assert.deepEqual(fsRecents(file, () => undefined).list(), [root]);
});
