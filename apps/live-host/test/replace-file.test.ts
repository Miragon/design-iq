/**
 * replaceFile (src/application/replace-file.ts) and the name of its temp file
 * (src/domain/temp-file.ts): a file is replaced in one step whatever it is
 * called, and the temp file is recognisable, so a crash's leftover can be
 * removed and kept out of the change lists.
 */
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { replaceFile } from "../src/application/replace-file.ts";
import { isReplaceTemp, replaceTempName } from "../src/domain/temp-file.ts";

const UUID = "3f2b8c1e-9a4d-4e7f-b6c5-0d1e2f3a4b5c";

test("a file named near the 255-byte limit is replaced: the temp name has a fixed length", async () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-replace-"));
  // 250 bytes: a model the create step writes without trouble. A temp name built
  // from it (`.<basename>.<uuid>.tmp`, 42 bytes more) failed with ENAMETOOLONG
  const name = `${"bearbeitung-".repeat(20)}${"x".repeat(5)}.bpmn`;
  assert.equal(Buffer.byteLength(name), 250);
  const file = join(dir, name);
  writeFileSync(file, "<old/>");
  await replaceFile(file, "<new/>");
  assert.equal(readFileSync(file, "utf8"), "<new/>");
  assert.deepEqual(readdirSync(dir), [name], "no temp file left beside it");
});

test("the temp file keeps the file's permission bits, and goes when the write fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "designiq-replace-"));
  const file = join(dir, "order.bpmn");
  writeFileSync(file, "<old/>");
  chmodSync(file, 0o755);
  await replaceFile(file, "<new/>");
  assert.equal(statSync(file).mode & 0o777, 0o755);
  // a folder that takes no new file: the write fails, the file keeps its text
  chmodSync(dir, 0o555);
  try {
    await assert.rejects(() => replaceFile(file, "<newer/>"), { code: "EACCES" });
  } finally {
    chmodSync(dir, 0o755);
  }
  assert.equal(readFileSync(file, "utf8"), "<new/>");
  assert.deepEqual(readdirSync(dir), ["order.bpmn"], "no temp file left");
});

test("the temp name is recognised, today's and the older one; a model's name never is", () => {
  const name = replaceTempName(UUID);
  assert.equal(name, `.designiq-${UUID}.tmp`);
  assert.equal(Buffer.byteLength(name), 50);
  assert.equal(isReplaceTemp(name), true);
  assert.equal(isReplaceTemp(`processes/sub/${name}`), true, "by the last segment of a repo path");
  assert.equal(isReplaceTemp(`processes/.order.bpmn.${UUID}.tmp`), true, "the older name, of the board repair");
  for (const model of [
    "processes/order.bpmn",
    "processes/.order.bpmn",
    "processes/order.tmp",
    `processes/designiq-${UUID}.tmp`,
    `processes/.designiq-${UUID}.tmp/order.bpmn`,
    `processes/.designiq-not-a-uuid.tmp`,
  ]) {
    assert.equal(isReplaceTemp(model), false, model);
  }
});
