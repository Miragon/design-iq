/**
 * New files and .gitignore (src/adapters/fs/create-file.ts, repo-init.ts): a
 * create whose write fails leaves no empty or half-written file behind that would
 * block the retry (create_model, a decision's first test file, init_content_repo's
 * designiq.yml), and init_content_repo appends to an existing .gitignore without
 * touching the bytes already there, and still succeeds when it cannot write it.
 *
 * A failing write comes from a child process whose file size limit is 0 (ulimit
 * -f 0, with SIGXFSZ handled): every write to a regular file fails with EFBIG,
 * as it would on a full disk.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";

import { isReplaceTemp } from "@designiq/content-core/replace";

import { createExclusive } from "../src/adapters/fs/create-file.ts";
import { fsRepoInit } from "../src/adapters/fs/repo-init.ts";
import { bpmnProcess, contextFor, makeRepo } from "./fixtures.ts";
import { fault } from "./fs-fault.ts";
import { tempDir } from "./temp-dir.ts";

/** the tests that fill the disk: a child whose file size limit is 0 (bash's ulimit -f, SIGXFSZ), which Windows has not */
const FILE_SIZE_LIMIT =
  process.platform === "win32" ? "Windows has no file size limit (ulimit -f) to fill the disk with" : false;

const moduleUrl = (path: string): string => JSON.stringify(new URL(path, import.meta.url).href);

/** `body` in a child that cannot write to any regular file; what it prints on stdout */
function withoutDiskSpace(body: string): string {
  const script = `
    process.on("SIGXFSZ", () => {});
    import { FileContentStore } from ${moduleUrl("../src/adapters/fs/store.ts")};
    import { fsRepoInit } from ${moduleUrl("../src/adapters/fs/repo-init.ts")};
    const code = (e) => e?.code ?? String(e);
    ${body}
  `;
  const child = spawnSync(
    "bash",
    ["-c", 'ulimit -f 0; exec "$0" --input-type=module -e "$1"', process.execPath, script],
    { encoding: "utf8", timeout: 20_000 },
  );
  assert.equal(child.status, 0, child.stderr);
  return child.stdout.trim();
}

/** the files of a folder a create leaves behind: hidden temp files */
const leftovers = (dir: string): string[] => readdirSync(dir).filter((n) => n.startsWith("."));

test(
  "a create whose write fails leaves nothing behind, and the retry creates the file",
  { skip: FILE_SIZE_LIMIT },
  async () => {
    const root = makeRepo({ "processes/order.bpmn": bpmnProcess() });
    const out = withoutDiskSpace(`
    const store = new FileContentStore();
    const repo = store.open(${JSON.stringify(root)});
    const model = await store.create(repo, "processes/new.bpmn", ${JSON.stringify(bpmnProcess("new", "New"))}).then(
      () => "created", code);
    const tests = await store.createTests(repo, "processes/order.tests.yaml", "cases: []\\n").then(() => "created", code);
    console.log(model, tests);
  `);
    assert.equal(out, "EFBIG EFBIG", "both writes failed as on a full disk");
    const models = join(root, "processes");
    assert.equal(existsSync(join(models, "new.bpmn")), false, "no empty model left behind");
    assert.equal(existsSync(join(models, "order.tests.yaml")), false, "no empty test file left behind");
    assert.deepEqual(leftovers(models), [], "no temp file left behind");

    const { store, repo } = contextFor(root);
    const retried = await store.create(repo, "processes/new.bpmn", bpmnProcess("new", "New"));
    assert.ok(retried.ok, "the retry is not refused as path/exists");
    assert.equal(readFileSync(join(models, "new.bpmn"), "utf8"), bpmnProcess("new", "New"));
    await store.createTests(repo, "processes/order.tests.yaml", "cases: []\n");
    assert.equal(readFileSync(join(models, "order.tests.yaml"), "utf8"), "cases: []\n");
    assert.deepEqual(leftovers(models), []);
  },
);

test(
  "init_content_repo whose write fails leaves no empty designiq.yml, and the retry succeeds",
  { skip: FILE_SIZE_LIMIT },
  () => {
    const dir = tempDir("designiq-init-full-");
    const out = withoutDiskSpace(`
    try { fsRepoInit.create(${JSON.stringify(dir)}, "processes"); console.log("created"); }
    catch (e) { console.log(code(e)); }
  `);
    assert.equal(out, "EFBIG");
    assert.equal(existsSync(join(dir, "designiq.yml")), false, "no empty designiq.yml left behind");
    assert.deepEqual(leftovers(dir), []);
    const created = fsRepoInit.create(dir, "processes");
    assert.equal(created.configFile, "designiq.yml");
    assert.match(readFileSync(join(dir, "designiq.yml"), "utf8"), /^models: processes$/m);
  },
);

test("init_content_repo appends to .gitignore and keeps every byte already there, whatever its encoding", () => {
  const dir = tempDir("designiq-init-latin1-");
  const before = Buffer.concat([
    Buffer.from("# "),
    Buffer.from([0xdc]), // "Ü" in Latin-1, not UTF-8
    Buffer.from("bersetzungen\r\nnode_modules"),
  ]);
  writeFileSync(join(dir, ".gitignore"), before);
  assert.equal(fsRepoInit.create(dir, "processes").gitignore, "updated");
  const after = readFileSync(join(dir, ".gitignore"));
  assert.ok(after.subarray(0, before.length).equals(before), "the bytes already there are unchanged");
  assert.equal(
    after.subarray(before.length).toString("utf8"),
    "\r\n# designIQ: lock and temporary files of a save\r\n.*.designiq-lock\r\n.designiq-*.tmp\r\n",
  );
});

test("a .gitignore init_content_repo cannot write is skipped: the repository is created all the same", () => {
  const dir = tempDir("designiq-init-ro-");
  mkdirSync(join(dir, "processes"));
  writeFileSync(join(dir, ".gitignore"), "node_modules\n");
  chmodSync(join(dir, ".gitignore"), 0o444);
  if (process.getuid?.() === 0) return; // root writes a read-only file anyway
  const created = fsRepoInit.create(dir, "processes");
  assert.equal(created.gitignore, "skipped");
  assert.equal(readFileSync(join(dir, ".gitignore"), "utf8"), "node_modules\n", "left as it was");
  assert.ok(existsSync(join(dir, "designiq.yml")));
});

// ── Windows (docs/local-designiq-design.md#path-gate) ──

test("on Windows a hard link refused with EISDIR (FAT, exFAT) takes the route without links", (t) => {
  const dir = tempDir("designiq-create-");
  const noLinks = fault(fs, "linkSync", () => "EISDIR");
  t.after(() => noLinks.restore());
  assert.equal(createExclusive(join(dir, "new.bpmn"), "<new/>", 0o644, { platform: "win32" }), true);
  assert.equal(readFileSync(join(dir, "new.bpmn"), "utf8"), "<new/>");
  assert.deepEqual(leftovers(dir), [], "no temp file left");
  assert.equal(
    createExclusive(join(dir, "new.bpmn"), "<other/>", 0o644, { platform: "win32" }),
    false,
    "never over it",
  );
  assert.equal(readFileSync(join(dir, "new.bpmn"), "utf8"), "<new/>");
  // elsewhere EISDIR is an error, as it was
  assert.throws(
    () => createExclusive(join(dir, "other.bpmn"), "<new/>", 0o644, { platform: "linux" }),
    (e) => (e as NodeJS.ErrnoException).code === "EISDIR",
  );
  noLinks.restore();
  assert.deepEqual(leftovers(dir), []);
});

test("on Windows the temp file's unlink is tried again for up to 1 s: a scan that holds it leaves no second link", (t) => {
  const dir = tempDir("designiq-create-");
  // isReplaceTemp reads a "/"-separated path: the basename, so a Windows path is read too
  const isTemp = (args: unknown[]): boolean => typeof args[0] === "string" && isReplaceTemp(basename(args[0]));
  let refusals = 0;
  const scanned = fault(fs, "unlinkSync", (_n, args) => (isTemp(args) && ++refusals <= 3 ? "EPERM" : undefined));
  t.after(() => scanned.restore());
  assert.equal(createExclusive(join(dir, "new.bpmn"), "<new/>", 0o644, { platform: "win32" }), true);
  scanned.restore();
  assert.equal(refusals, 4, "three refused unlinks, then the temp file went");
  assert.deepEqual(leftovers(dir), [], "no temp file left");
  assert.equal(statSync(join(dir, "new.bpmn")).nlink, 1, "the new file has one link: the next save takes it");

  // held past the second: the create still stands, and gives up on the temp file
  const other = tempDir("designiq-create-");
  const held = fault(fs, "unlinkSync", (_n, args) => (isTemp(args) ? "EBUSY" : undefined));
  t.after(() => held.restore());
  const started = Date.now();
  assert.equal(createExclusive(join(other, "new.bpmn"), "<new/>", 0o644, { platform: "win32" }), true);
  held.restore();
  const waited = Date.now() - started;
  assert.ok(waited >= 900 && waited < 2000, `about 1 s waited (${waited} ms)`);
  // elsewhere the unlink is tried once, as before
  const once = tempDir("designiq-create-");
  const refused = fault(fs, "unlinkSync", (_n, args) => (isTemp(args) ? "EPERM" : undefined));
  t.after(() => refused.restore());
  assert.equal(createExclusive(join(once, "new.bpmn"), "<new/>", 0o644, { platform: "linux" }), true);
  refused.restore();
  assert.equal(refused.calls(), 1);
});
