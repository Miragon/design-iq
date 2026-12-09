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
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { mock, test, type TestContext } from "node:test";

import { replaceTempName } from "@designiq/content-core/replace";

import { openContentRepo } from "../src/adapters/fs/content-repo.ts";
import { lockPathFor } from "../src/adapters/fs/lock.ts";
import { createRefusal, type GateIntent, gatePath } from "../src/adapters/fs/path-gate.ts";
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

/** the refusal the gate throws for `path` (a raw error fails the test, as it would reach the caller) */
function refusalOf(root: string, path: string, intent: GateIntent, kind: "model" | "tests" = "model"): Refusal {
  try {
    gatePath(openContentRepo(root), path, { intent, kind });
  } catch (e) {
    if (e instanceof Refusal) return e;
    const { code, syscall } = e as NodeJS.ErrnoException;
    assert.fail(`${intent} ${kind} ${path}: a raw ${String(code)} from ${String(syscall)}, no refusal`);
  }
  return assert.fail(`${intent} ${kind} ${path}: not refused`);
}

/** what a refusal says (message and facts) that it must not: an absolute path of this machine, an errno */
function unsafeIn(refusal: Refusal, absolute: readonly string[]): string[] {
  const said = [refusal.message, ...Object.values(refusal.facts ?? {}).map(String)];
  return [...absolute, "ENOENT", "ELOOP", "ENOTDIR", "EACCES", "EPERM"].filter((x) => said.some((s) => s.includes(x)));
}

/** the refusal of a create through `link` on the way to `path`, a link that leads to no folder */
const leadsNowhere = (link: string, path: string): string =>
  `Refused: ${link} on the way to ${path} is a link that leads to no folder (its target is missing or out of ` +
  "reach, or the links lead in a circle); nothing is created through it. Pass another path.";

/**
 * A link to a file: a symbolic link, which Windows lets only an account with the privilege (or Developer Mode)
 * create; a junction there takes none, so the folder links below are junctions (elsewhere the type is ignored)
 */
function fileLink(t: TestContext, target: string, link: string): boolean {
  try {
    symlinkSync(target, link, "file");
    return true;
  } catch (e) {
    if (process.platform !== "win32" || (e as NodeJS.ErrnoException).code !== "EPERM") throw e;
    t.skip("a symbolic link to a file on Windows needs a privilege this account lacks");
    return false;
  }
}

test("a create through a folder link that leads nowhere is refused as path/symlink, naming the link by its repo path", () => {
  // where the links once led: outside the repository, and a folder of the models folder that is gone
  const away = tempDir("designiq-gone-");
  const root = makeRepo({ "processes/notes.md": "# Notes\n" });
  mkdirSync(join(root, "processes/a"));
  symlinkSync(join(away, "gone"), join(root, "processes/gone"), "junction");
  symlinkSync(join(root, "processes/removed"), join(root, "processes/gone-in"), "junction");
  symlinkSync(join(away, "gone"), join(root, "processes/a/gone"), "junction");
  symlinkSync(join(root, "processes/l2"), join(root, "processes/l1"), "junction");
  symlinkSync(join(root, "processes/l1"), join(root, "processes/l2"), "junction");
  symlinkSync(join(root, "processes/notes.md/sub"), join(root, "processes/via-file"), "junction");
  // the models folder itself a link whose folder is gone
  const bare = makeRepo();
  rmSync(join(bare, "processes"), { recursive: true });
  symlinkSync(join(away, "models"), join(bare, "processes"), "junction");
  const cases: Array<[string, string, string]> = [
    [root, "processes/gone/new.bpmn", "processes/gone"],
    [root, "processes/gone-in/new.bpmn", "processes/gone-in"],
    [root, "processes/a/gone/b/new.bpmn", "processes/a/gone"],
    [root, "processes/l1/new.bpmn", "processes/l1"],
    [root, "processes/l1/x/new.bpmn", "processes/l1"],
    [root, "processes/via-file/new.bpmn", "processes/via-file"],
    [bare, "processes/new.bpmn", "processes"],
  ];
  const absolute = [root, bare, away, realpathSync.native(root), realpathSync.native(bare), realpathSync.native(away)];
  for (const [repo, model, link] of cases) {
    for (const kind of ["model", "tests"] as const) {
      const path = kind === "model" ? model : model.replace(/\.bpmn$/, ".tests.yaml");
      const refused = refusalOf(repo, path, "create", kind);
      assert.equal(refused.code, "path/symlink", `create ${kind} ${path}: code`);
      assert.deepEqual(refused.facts, { path, link }, `create ${kind} ${path}: facts`);
      assert.equal(refused.message, leadsNowhere(link, path), `create ${kind} ${path}: message`);
      assert.deepEqual(unsafeIn(refused, absolute), [], `create ${kind} ${path}: no absolute path, no errno`);
      // a read and a write find no such file, as ever
      for (const intent of ["read", "write"] as const) {
        const notFound = refusalOf(repo, path, intent, kind);
        assert.equal(notFound.code, "path/not-found", `${intent} ${kind} ${path}`);
        assert.deepEqual(unsafeIn(notFound, absolute), [], `${intent} ${kind} ${path}: no absolute path, no errno`);
      }
    }
  }
  assert.deepEqual(readdirSync(away), [], "nothing made where a link leads");
});

test(
  "POSIX: a create through a folder link whose target this user may not reach is refused as path/symlink too",
  {
    skip:
      process.platform === "win32" || process.getuid?.() === 0
        ? "file modes do not keep this user out (Windows, root)"
        : false,
  },
  (t) => {
    // a link to a folder behind one this user may not search, and a link to a folder it may not search itself
    const away = tempDir("designiq-shut-");
    const root = makeRepo();
    mkdirSync(join(away, "locked/inner"), { recursive: true });
    mkdirSync(join(away, "closed"));
    symlinkSync(join(away, "locked/inner"), join(root, "processes/locked"), "junction");
    symlinkSync(join(away, "closed"), join(root, "processes/closed"), "junction");
    for (const shut of ["locked", "closed"]) {
      chmodSync(join(away, shut), 0o000);
      t.after(() => chmodSync(join(away, shut), 0o755));
    }
    const cases: Array<[string, string]> = [
      ["processes/locked/new.bpmn", "processes/locked"],
      ["processes/locked/x/new.bpmn", "processes/locked"],
      ["processes/closed/new.bpmn", "processes/closed"],
    ];
    const absolute = [root, away, realpathSync.native(root), realpathSync.native(away)];
    for (const [model, link] of cases) {
      for (const kind of ["model", "tests"] as const) {
        const path = kind === "model" ? model : model.replace(/\.bpmn$/, ".tests.yaml");
        const refused = refusalOf(root, path, "create", kind);
        assert.equal(refused.code, "path/symlink", `create ${kind} ${path}: code`);
        assert.deepEqual(refused.facts, { path, link }, `create ${kind} ${path}: facts`);
        assert.equal(refused.message, leadsNowhere(link, path), `create ${kind} ${path}: message`);
        assert.deepEqual(unsafeIn(refused, absolute), [], `create ${kind} ${path}: no absolute path, no errno`);
        for (const intent of ["read", "write"] as const) {
          const notFound = refusalOf(root, path, intent, kind);
          assert.equal(notFound.code, "path/not-found", `${intent} ${kind} ${path}`);
          assert.deepEqual(unsafeIn(notFound, absolute), [], `${intent} ${kind} ${path}: no absolute path, no errno`);
        }
      }
    }
  },
);

/**
 * the refusal of a create in `folder` on the way to `path`, an ordinary folder this user may not open or write
 * to; a decision's test file has its path from the .dmn, so it offers no other path
 */
const noAccess = (folder: string, path: string): string =>
  `Refused: ${folder} on the way to ${path} is a folder designIQ may not open or write to; nothing is created ` +
  (path.endsWith(".tests.yaml")
    ? "in it. A decision's test file lies beside its .dmn: change the folder's permissions."
    : "in it. Pass another path, or change the folder's permissions.");

test(
  "POSIX: a create in an ordinary folder this user may not open or write to is refused as path/no-access, by its repo path",
  {
    skip:
      process.platform === "win32" || process.getuid?.() === 0
        ? "file modes do not keep this user out (Windows, root)"
        : false,
  },
  (t) => {
    // a folder this user may not search, one it may list but not search, one it may search but not write to
    const root = makeRepo();
    for (const [folder, mode] of [
      ["processes/shut", 0o000],
      ["processes/dark", 0o644],
      ["processes/fixed", 0o555],
    ] as const) {
      mkdirSync(join(root, folder));
      chmodSync(join(root, folder), mode);
      t.after(() => chmodSync(join(root, folder), 0o755));
    }
    const cases: Array<[string, string]> = [
      ["processes/shut/new.bpmn", "processes/shut"],
      ["processes/shut/x/new.bpmn", "processes/shut"],
      ["processes/dark/new.bpmn", "processes/dark"],
      ["processes/fixed/new.bpmn", "processes/fixed"],
      ["processes/fixed/x/new.bpmn", "processes/fixed"],
    ];
    const absolute = [root, realpathSync.native(root)];
    for (const [model, folder] of cases) {
      for (const kind of ["model", "tests"] as const) {
        const path = kind === "model" ? model : model.replace(/\.bpmn$/, ".tests.yaml");
        const refused = refusalOf(root, path, "create", kind);
        assert.equal(refused.code, "path/no-access", `create ${kind} ${path}: code`);
        assert.deepEqual(refused.facts, { path, folder }, `create ${kind} ${path}: facts`);
        assert.equal(refused.message, noAccess(folder, path), `create ${kind} ${path}: message`);
        assert.deepEqual(unsafeIn(refused, absolute), [], `create ${kind} ${path}: no absolute path, no errno`);
      }
    }
    // a folder it may write to beside them creates as before
    assert.equal(gate(root, "processes/open/new.bpmn", "create"), "ok");
  },
);

test("a create the system refuses after the gate (Windows checks a folder's ACL only then) is refused by its repo path too", () => {
  const root = makeRepo();
  mkdirSync(join(root, "processes/acl"));
  const repo = openContentRepo(root);
  // the store creates at the gate's path, which lies under the repository's real root (macOS: /private/var for
  // /var, Windows: a long name for RUNNER~1), so the refusal is looked at there
  const at = (path: string): string => join(repo.root, path);
  const errno = (code: string): NodeJS.ErrnoException => Object.assign(new Error(`${code}: ${root}`), { code });
  for (const code of ["EACCES", "EPERM"]) {
    for (const [path, folder] of [
      ["processes/acl/new.bpmn", "processes/acl"],
      ["processes/acl/a/b/new.bpmn", "processes/acl"],
      ["processes/acl/new.tests.yaml", "processes/acl"],
    ] as const) {
      // the POSIX words on every system: Windows has its own, below
      const refused = createRefusal(repo, at(path), path, errno(code), "linux");
      assert.equal(refused?.code, "path/no-access", `${code} ${path}: code`);
      assert.deepEqual(refused?.facts, { path, folder }, `${code} ${path}: facts`);
      assert.equal(refused?.message, noAccess(folder, path), `${code} ${path}: message`);
    }
  }
  // any other error stays the error it is
  assert.equal(createRefusal(repo, at("processes/acl/new.bpmn"), "processes/acl/new.bpmn", errno("ENOSPC")), undefined);
  // on Windows Controlled folder access refuses a new file with the same errnos (lock.ts lockedOut): named too
  const windows = (path: string): string | undefined =>
    createRefusal(repo, at(path), path, errno("EPERM"), "win32")?.message;
  assert.equal(
    windows("processes/acl/new.bpmn"),
    "Refused: processes/acl on the way to processes/acl/new.bpmn is a folder designIQ may not open or write to; " +
      "nothing is created in it. Controlled folder access (Windows Security) or the folder's permissions can do " +
      "that; allow the app there or pass another path.",
  );
  assert.equal(
    windows("processes/acl/new.tests.yaml"),
    "Refused: processes/acl on the way to processes/acl/new.tests.yaml is a folder designIQ may not open or write " +
      "to; nothing is created in it. Controlled folder access (Windows Security) or the folder's permissions can " +
      "do that; allow the app there (a decision's test file lies beside its .dmn).",
  );
});

test("a link to a file on the way and a link that leads nowhere at the name keep their refusals; a read finds nothing", (t) => {
  const away = tempDir("designiq-gone-");
  const root = makeRepo({ "processes/notes.md": "# Notes\n" });
  if (!fileLink(t, join(root, "processes/notes.md"), join(root, "processes/f"))) return;
  fileLink(t, join(away, "nowhere.bpmn"), join(root, "processes/out.bpmn"));
  fileLink(t, join(root, "processes/nowhere.bpmn"), join(root, "processes/new.bpmn"));
  fileLink(t, join(root, "processes/self.bpmn"), join(root, "processes/self.bpmn"));
  fileLink(t, join(away, "nowhere.tests.yaml"), join(root, "processes/out.tests.yaml"));
  const absolute = [root, away, realpathSync.native(root), realpathSync.native(away)];
  const kindOf = (path: string): "model" | "tests" => (path.endsWith(".tests.yaml") ? "tests" : "model");
  // path, intent, code and the words of today's refusals, kept
  type Case = [string, GateIntent, string, string];
  const cases: Case[] = [
    ...["processes/f/new.bpmn", "processes/f/x/new.bpmn", "processes/f/new.tests.yaml"].map((path): Case => [
      path,
      "create",
      "path/not-a-folder",
      `Refused: a folder on the way to ${path} is a file.`,
    ]),
    ...["processes/out.bpmn", "processes/new.bpmn", "processes/self.bpmn", "processes/out.tests.yaml"].map(
      (path): Case => [
        path,
        "create",
        "path/exists",
        `Refused: ${path} exists already; create_model never replaces a file.`,
      ],
    ),
    ...["processes/f/new.bpmn", "processes/out.bpmn", "processes/new.bpmn", "processes/self.bpmn"].flatMap((path) =>
      (["read", "write"] as const).map((intent): Case => [
        path,
        intent,
        "path/not-found",
        `Not found: ${path}. list_models shows the models of this repository.`,
      ]),
    ),
  ];
  for (const [path, intent, code, message] of cases) {
    const kind = kindOf(path);
    const refused = refusalOf(root, path, intent, kind);
    assert.equal(refused.code, code, `${intent} ${kind} ${path}: code`);
    assert.equal(refused.message, message, `${intent} ${kind} ${path}: message`);
    assert.deepEqual(unsafeIn(refused, absolute), [], `${intent} ${kind} ${path}: no absolute path, no errno`);
  }
  assert.deepEqual(readdirSync(away), [], "nothing made where a link leads");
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
