/**
 * The path gate (src/adapters/fs/path-gate.ts, docs/local-designiq-design.md#path-gate)
 * and opening a content repository (src/adapters/fs/content-repo.ts): traversal,
 * absolute and hidden paths, the write path's own temp and lock names, paths
 * outside the models folder as written and through a symlink, hard links,
 * read-only files, and what a create may and may not do.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { mock, test } from "node:test";

import { replaceTempName } from "@designiq/content-core/replace";

import { openContentRepo } from "../src/adapters/fs/content-repo.ts";
import { lockPathFor } from "../src/adapters/fs/lock.ts";
import { type GateIntent, gatePath } from "../src/adapters/fs/path-gate.ts";
import { fsRepoInit } from "../src/adapters/fs/repo-init.ts";
import { Refusal } from "../src/domain/refusal.ts";
import { bpmnProcess, makeRepo } from "./fixtures.ts";
import { tempDir } from "./temp-dir.ts";

/** the code of the refusal the gate throws, or "ok" */
function gate(root: string, path: string, intent: GateIntent = "read", kind: "model" | "tests" = "model"): string {
  try {
    gatePath(openContentRepo(root), path, { intent, kind });
    return "ok";
  } catch (e) {
    if (e instanceof Refusal) return e.code;
    throw e;
  }
}

test("traversal, absolute, drive-letter, backslash and NUL paths are refused", () => {
  const root = makeRepo({ "processes/order.bpmn": bpmnProcess() });
  assert.equal(gate(root, "processes/order.bpmn"), "ok");
  assert.equal(gate(root, "processes/../designiq.yml"), "path/traversal");
  assert.equal(gate(root, "../order.bpmn"), "path/traversal");
  assert.equal(gate(root, "processes/sub/../../order.bpmn"), "path/traversal");
  assert.equal(gate(root, join(root, "processes/order.bpmn")), "path/absolute", "the platform's own absolute path");
  assert.equal(gate(root, "C:/processes/order.bpmn"), "path/absolute");
  // a Windows path as Explorer copies it is refused as absolute, the refusal that names the cure, on every platform
  assert.equal(gate(root, "C:\\Users\\me\\designIQ\\order.bpmn"), "path/absolute");
  assert.equal(gate(root, "processes\\order.bpmn"), "path/invalid");
  assert.equal(gate(root, "processes/order.bpmn\0.txt"), "path/invalid");
  assert.equal(gate(root, ""), "path/required");
});

test("hidden, .git and node_modules segments, empty segments and non-model files are refused", () => {
  const root = makeRepo({ "processes/order.bpmn": bpmnProcess() }, { models: "." });
  assert.equal(gate(root, ".git/order.bpmn"), "path/hidden");
  assert.equal(gate(root, "processes/.hidden/order.bpmn"), "path/hidden");
  assert.equal(gate(root, "node_modules/x/order.bpmn"), "path/hidden");
  assert.equal(gate(root, "processes//order.bpmn"), "path/hidden");
  assert.equal(gate(root, "./processes/order.bpmn"), "path/hidden");
  assert.equal(gate(root, "processes/order.txt"), "path/not-a-model");
  assert.equal(gate(root, "designiq.yml"), "path/not-a-model");
  assert.equal(gate(root, "processes/order.tests.yaml"), "path/not-a-model", "a test file is no model");
  assert.equal(gate(root, "processes/order.tests.yaml", "read", "tests"), "path/not-found");
  assert.equal(gate(root, "processes/order.bpmn", "read", "tests"), "path/not-a-model");
});

test("the write path's own temp and lock files are refused by name", () => {
  const root = makeRepo({ "processes/order.bpmn": bpmnProcess() });
  const temp = replaceTempName("3f2b8c1e-9a4d-4e7f-b6c5-0d1e2f3a4b5c");
  writeFileSync(join(root, "processes", temp), "x");
  writeFileSync(lockPathFor(join(root, "processes/order.bpmn")), "{}");
  assert.equal(gate(root, `processes/${temp}`), "path/reserved");
  assert.equal(gate(root, "processes/.order.bpmn.designiq-lock"), "path/reserved");
  assert.equal(gate(root, "processes/.designiq-takeover-abc.designiq-lock"), "path/reserved");
});

test("a path outside the models folder is refused, as written and through a symlink", () => {
  const outside = join(tempDir("designiq-outside-"), "elsewhere.bpmn");
  writeFileSync(outside, bpmnProcess());
  const root = makeRepo({
    "processes/order.bpmn": bpmnProcess(),
    "other/loose.bpmn": bpmnProcess(),
    ".git/config.bpmn": "x",
  });
  assert.equal(gate(root, "other/loose.bpmn"), "path/outside-models");
  assert.equal(gate(root, "loose.bpmn"), "path/outside-models");
  symlinkSync(outside, join(root, "processes/out.bpmn"));
  assert.equal(gate(root, "processes/out.bpmn"), "path/symlink", "a link out of the repository");
  symlinkSync(join(root, "other/loose.bpmn"), join(root, "processes/sideways.bpmn"));
  assert.equal(gate(root, "processes/sideways.bpmn"), "path/symlink", "a link out of the models folder");
  symlinkSync(join(root, ".git/config.bpmn"), join(root, "processes/git.bpmn"));
  assert.equal(gate(root, "processes/git.bpmn"), "path/symlink", "a link into .git");
  // a link to another model of the same notation inside the models folder is fine
  symlinkSync(join(root, "processes/order.bpmn"), join(root, "processes/alias.bpmn"));
  assert.equal(gate(root, "processes/alias.bpmn", "write"), "ok");
  // ... but not to a file of another notation
  writeFileSync(join(root, "processes/rules.dmn"), "<definitions/>");
  symlinkSync(join(root, "processes/rules.dmn"), join(root, "processes/fake.bpmn"));
  assert.equal(gate(root, "processes/fake.bpmn"), "path/symlink");
  // a folder link out of the models folder
  const away = tempDir("designiq-away-");
  writeFileSync(join(away, "x.bpmn"), bpmnProcess());
  symlinkSync(away, join(root, "processes/away"));
  assert.equal(gate(root, "processes/away/x.bpmn"), "path/symlink");
  assert.equal(gate(root, "processes/away/new.bpmn", "create"), "path/symlink");
});

test("a models folder that leaves the repository through a symlink is not opened", () => {
  const away = tempDir("designiq-away-");
  const base = makeRepo({}, { models: "models" });
  symlinkSync(away, join(base, "models-link"));
  writeFileSync(join(base, "designiq.yml"), "models: models-link\n");
  assert.throws(
    () => openContentRepo(base),
    (e) => e instanceof Refusal && e.code === "repo/models-folder",
  );
  // a contract file that names no folder, or one above the repository
  writeFileSync(join(base, "designiq.yml"), "models: ../up\n");
  assert.throws(
    () => openContentRepo(base),
    (e) => e instanceof Refusal && e.code === "repo/no-models-folder",
  );
  writeFileSync(join(base, "designiq.yml"), "title: x\n");
  assert.throws(
    () => openContentRepo(base),
    (e) => e instanceof Refusal && e.code === "repo/no-models-folder",
  );
});

test("the models folder is judged by the native realpath: a junction into .git the JS realpath spells .GIT is refused", (t) => {
  // on Windows the JS realpath keeps a junction's stored spelling, so ".GIT\\hooks" passed a check for ".git"; the
  // native one gives the volume's spelling. Linux makes no junction: the native realpath says where it leads
  const base = makeRepo({}, { models: "models" });
  mkdirSync(join(base, ".git", "hooks"), { recursive: true });
  mkdirSync(join(base, "junction"));
  writeFileSync(join(base, "designiq.yml"), "models: junction\n");
  const native = realpathSync.native;
  const junction = join(native(base), "junction");
  const resolved = mock.method(realpathSync, "native", (p: string) =>
    p === junction ? join(native(base), ".git", "hooks") : native(p),
  );
  t.after(() => resolved.mock.restore());
  assert.throws(
    () => openContentRepo(base),
    (e) => e instanceof Refusal && e.code === "repo/models-folder" && /leads into \.git/.test(e.message),
  );
  const fresh = tempDir("designiq-init-junction-");
  mkdirSync(join(fresh, ".git", "hooks"), { recursive: true });
  mkdirSync(join(fresh, "junction"));
  const freshJunction = join(native(fresh), "junction");
  resolved.mock.restore();
  const again = mock.method(realpathSync, "native", (p: string) =>
    p === freshJunction ? join(native(fresh), ".git", "hooks") : native(p),
  );
  t.after(() => again.mock.restore());
  assert.throws(
    () => fsRepoInit.create(fresh, "junction"),
    (e) => e instanceof Refusal && e.code === "init/models-folder" && /leads into \.git/.test(e.message),
  );
  again.mock.restore();
  assert.equal(existsSync(join(fresh, "designiq.yml")), false, "nothing written");
});

test("a designiq.yml with a UTF-8 or UTF-16LE byte order mark is read", () => {
  const utf8 = makeRepo({}, { config: "\uFEFFmodels: processes\n" });
  assert.equal(openContentRepo(utf8).models, "processes");
  const utf16 = makeRepo(
    {},
    { config: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("models: processes\r\n", "utf16le")]) },
  );
  assert.equal(openContentRepo(utf16).models, "processes");
  const traversal = makeRepo(
    {},
    { config: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("models: ../x\n", "utf16le")]) },
  );
  assert.throws(
    () => openContentRepo(traversal),
    (e) => e instanceof Refusal && e.code === "repo/no-models-folder",
  );
});

test("a missing file, a folder and a file seen through a file are no model", () => {
  const root = makeRepo({ "processes/order.bpmn": bpmnProcess() });
  mkdirSync(join(root, "processes/dir.bpmn"));
  assert.equal(gate(root, "processes/missing.bpmn"), "path/not-found");
  assert.equal(gate(root, "processes/dir.bpmn"), "path/not-a-file");
  assert.equal(gate(root, "processes/order.bpmn/x.bpmn"), "path/not-found");
  // another spelling of the name: no file on a file system that keeps case apart (Linux), the file under another
  // name on one that ignores it (macOS, Windows), which the gate refuses
  const ignoresCase = existsSync(join(root, "processes/ORDER.bpmn"));
  assert.equal(
    gate(root, "processes/Order.bpmn"),
    ignoresCase ? "path/spelling" : "path/not-found",
    "another spelling of the name is no file here",
  );
});

test("a write refuses a file with more than one hard link and a read-only file; a read takes both", () => {
  const root = makeRepo({ "processes/order.bpmn": bpmnProcess(), "processes/locked.bpmn": bpmnProcess() });
  linkSync(join(root, "processes/order.bpmn"), join(root, "processes/twin.bpmn"));
  assert.equal(gate(root, "processes/twin.bpmn", "read"), "ok");
  assert.equal(gate(root, "processes/twin.bpmn", "write"), "path/hard-link");
  assert.equal(gate(root, "processes/order.bpmn", "write"), "path/hard-link");
  chmodSync(join(root, "processes/locked.bpmn"), 0o444);
  assert.equal(gate(root, "processes/locked.bpmn", "read"), "ok");
  assert.equal(gate(root, "processes/locked.bpmn", "write"), "path/read-only");
});

test("a second link that is a create's own temp file (held past its wait, a crash) is removed; another one is not", () => {
  const root = makeRepo({ "processes/order.bpmn": bpmnProcess(), "processes/other.bpmn": bpmnProcess() });
  // createExclusive links its temp file to the new name, then removes the temp file: here the removal never came
  const temp = join(root, "processes", replaceTempName("3f2b8c1e-9a4d-4e7f-b6c5-0d1e2f3a4b5c"));
  linkSync(join(root, "processes/order.bpmn"), temp);
  assert.equal(gate(root, "processes/order.bpmn", "read"), "ok", "a read leaves it");
  assert.ok(existsSync(temp));
  assert.equal(gate(root, "processes/order.bpmn", "write"), "ok", "a write removes designIQ's own link first");
  assert.equal(existsSync(temp), false);
  assert.equal(statSync(join(root, "processes/order.bpmn")).nlink, 1);
  // a temp file of the same name pattern that is another file is no link of the model's: left alone, and a link the
  // user made still refuses the write
  const stray = join(root, "processes", replaceTempName("00000000-0000-4000-8000-000000000000"));
  writeFileSync(stray, "x");
  linkSync(join(root, "processes/other.bpmn"), join(root, "processes/twin.bpmn"));
  assert.equal(gate(root, "processes/other.bpmn", "write"), "path/hard-link");
  assert.ok(existsSync(stray), "another file is left alone");
  assert.ok(existsSync(join(root, "processes/twin.bpmn")), "the user's link is left alone");
});

test("a create resolves the deepest existing folder and refuses anything at the path", () => {
  const root = makeRepo({ "processes/order.bpmn": bpmnProcess(), "processes/notes.md": "# x\n" });
  assert.equal(gate(root, "processes/new.bpmn", "create"), "ok");
  assert.equal(gate(root, "processes/a/b/new.bpmn", "create"), "ok", "missing folders are created");
  assert.equal(gate(root, "processes/order.bpmn", "create"), "path/exists");
  symlinkSync(join(root, "processes/nowhere.bpmn"), join(root, "processes/dangling.bpmn"));
  assert.equal(gate(root, "processes/dangling.bpmn", "create"), "path/exists", "a dangling link counts");
  assert.equal(gate(root, "processes/notes.md/new.bpmn", "create"), "path/not-a-folder");
  assert.equal(gate(root, "other/new.bpmn", "create"), "path/outside-models");
});

test("messages echo the caller's path and the server's own words only", () => {
  const root = makeRepo({ "processes/order.bpmn": bpmnProcess() });
  try {
    gatePath(openContentRepo(root), "processes/../designiq.yml", { intent: "read" });
    assert.fail("refused");
  } catch (e) {
    assert.ok(e instanceof Refusal);
    assert.equal(
      e.message,
      'Refused: processes/../designiq.yml contains "..". Pass a repo-relative path, as list_models gives it.',
    );
  }
});
