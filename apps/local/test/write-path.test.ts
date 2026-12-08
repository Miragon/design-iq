/**
 * The write path of the file store (src/adapters/fs/store.ts,
 * docs/local-designiq-design.md#write-path): an unedited save keeps the bytes, a
 * file whose bytes would not survive is refused untouched, the mode and a symlink
 * survive, a stale baseVersion is the Live Host's conflict, a gate refusal leaves
 * the file as it was, a Wardley map's untouched lines stay as written, and the
 * returned token is the hash of what is on disk. A store handed a gate (designIQ
 * local's server hands it the change worker's) runs its content checks through it,
 * before the file's lock: a second save of the file while they wait is a conflict,
 * never content/locked, and a file changed back to the caller's base meanwhile is
 * checked again as it is now.
 */
import assert from "node:assert/strict";
import fs, {
  chmodSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import fsp from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

import { baseVersionOf, contentGate } from "@designiq/content-core";
import { docCodecForPath } from "@designiq/notations/codecs";
import { templateFor } from "@designiq/notations/templates";
import { parseDSL, serializeDSL } from "@miragon/wardley-dsl";

import type { FileStoreOptions } from "../src/adapters/fs/store.ts";
import { Refusal } from "../src/domain/refusal.ts";
import { startContenders } from "./contenders.ts";
import { bpmnProcess, canary, contextFor, makeRepo } from "./fixtures.ts";
import { fault } from "./fs-fault.ts";

/** the files of a folder the write path leaves behind: temp files and locks */
function leftovers(dir: string): string[] {
  return readdirSync(dir).filter((n) => n.includes(".designiq-") || n.startsWith(".designiq"));
}

const PATH = "processes/order.bpmn";

test("an unedited save keeps a byte order mark and CRLF line ends byte for byte", async () => {
  const bytes = Buffer.from("﻿# Order\r\n\r\nThe order is checked.\r\n", "utf8");
  const root = makeRepo({ "processes/order.md": bytes });
  const { store, repo } = contextFor(root);
  const read = await store.read(repo, "processes/order.md");
  const out = await store.save(repo, "processes/order.md", { content: read.content, baseVersion: read.baseVersion });
  assert.equal(out.ok, true);
  assert.ok(
    readFileSync(join(root, "processes/order.md")).equals(bytes),
    "order.md: bytes changed by an unedited save",
  );
});

test("a file that is not UTF-8 is refused and left as it is", async () => {
  const bytes = Buffer.from([0x23, 0x20, 0x43, 0x61, 0x66, 0xe9, 0x0a]); // "# Café" in Latin-1
  const root = makeRepo({ "processes/cafe.md": bytes });
  const { store, repo } = contextFor(root);
  const read = await store.read(repo, "processes/cafe.md");
  await assert.rejects(
    store.save(repo, "processes/cafe.md", { content: "# Cafe\n", baseVersion: read.baseVersion }),
    (e) => e instanceof Refusal && e.code === "content/not-utf8",
  );
  assert.ok(readFileSync(join(root, "processes/cafe.md")).equals(bytes));
  assert.deepEqual(leftovers(join(root, "processes")), []);
});

/** Windows keeps no POSIX file mode: chmod there only sets or clears the read-only flag */
const POSIX_MODES = process.platform !== "win32";

test("a save keeps the file's mode and writes through a symlink, which stays one", async () => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  if (POSIX_MODES) chmodSync(join(root, PATH), 0o640);
  symlinkSync(join(root, PATH), join(root, "processes/alias.bpmn"));
  const { store, repo } = contextFor(root);
  const read = await store.read(repo, "processes/alias.bpmn");
  const next = bpmnProcess("order", "Order handling");
  const out = await store.save(repo, "processes/alias.bpmn", { content: next, baseVersion: read.baseVersion });
  assert.equal(out.ok, true);
  if (POSIX_MODES) assert.equal(statSync(join(root, PATH)).mode & 0o777, 0o640);
  assert.ok(lstatSync(join(root, "processes/alias.bpmn")).isSymbolicLink());
  assert.equal(readFileSync(join(root, PATH), "utf8"), next);
});

test("the returned token is the hash of what is on disk, and the next save takes it", async () => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const { store, repo } = contextFor(root);
  const first = await store.read(repo, PATH);
  const a = await store.save(repo, PATH, { content: bpmnProcess("order", "A"), baseVersion: first.baseVersion });
  assert.ok(a.ok);
  assert.equal(a.result.baseVersion, baseVersionOf(readFileSync(join(root, PATH), "utf8")));
  assert.equal(a.result.path, PATH);
  assert.deepEqual(a.result.warnings, []);
  assert.equal(await store.version(repo, PATH), a.result.baseVersion);
  const b = await store.save(repo, PATH, { content: bpmnProcess("order", "B"), baseVersion: a.result.baseVersion });
  assert.equal(b.ok, true);
});

test("a stale baseVersion is the Live Host's conflict, and the file stays as the other writer left it", async () => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const { store, repo } = contextFor(root);
  const stale = (await store.read(repo, PATH)).baseVersion;
  const theirs = bpmnProcess("order", "Changed in the editor");
  writeFileSync(join(root, PATH), theirs);
  const out = await store.save(repo, PATH, { content: bpmnProcess("order", "Mine"), baseVersion: stale });
  assert.ok(!out.ok && "conflict" in out);
  assert.deepEqual(out.conflict, {
    error: "the document changed since your last read; re-derive your edit against currentContent and retry",
    code: "content/conflict",
    path: PATH,
    currentContent: theirs,
    currentXml: theirs,
    baseVersion: baseVersionOf(theirs),
  });
  assert.equal(readFileSync(join(root, PATH), "utf8"), theirs);
  assert.deepEqual(leftovers(join(root, "processes")), []);
});

test("a gate refusal leaves the bytes untouched and no temp file or lock behind", async () => {
  const original = bpmnProcess();
  const root = makeRepo({ [PATH]: original });
  const { store, repo } = contextFor(root);
  const read = await store.read(repo, PATH);
  const broken = `<bpmn:definitions><bpmn:process id="${canary()}">`;
  const out = await store.save(repo, PATH, { content: broken, baseVersion: read.baseVersion });
  assert.ok(!out.ok && "refused" in out);
  assert.equal(out.refused.code, "content/invalid-model");
  assert.equal(out.refused.status, 422);
  assert.ok(readFileSync(join(root, PATH)).equals(Buffer.from(original)));
  assert.deepEqual(leftovers(join(root, "processes")), []);
  // a gate refusal wins over a stale token, as on the Live Host
  const stale = await store.save(repo, PATH, { content: broken, baseVersion: "stale" });
  assert.ok(!stale.ok && "refused" in stale);
});

test('lint "warn" saves a text with validator errors and reports them; "block" refuses it', async () => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const { store, repo } = contextFor(root);
  const read = await store.read(repo, PATH);
  // a task without its shape: BPMNDI coverage is an ERROR
  const undrawn = bpmnProcess("order", "Order", '\n    <bpmn:task id="Task_2" name="Ship order" />');
  const blocked = await store.save(repo, PATH, { content: undrawn, baseVersion: read.baseVersion });
  assert.ok(!blocked.ok && "refused" in blocked);
  assert.ok((blocked.findings ?? []).some((f) => f.severity === "ERROR"));
  const warned = await store.save(repo, PATH, { content: undrawn, baseVersion: read.baseVersion, lint: "warn" });
  assert.ok(warned.ok);
  assert.ok((warned.result.errors ?? []).length > 0);
  assert.equal(readFileSync(join(root, PATH), "utf8"), undrawn);
});

test("a board its strict reader refuses is never saved, whatever lint says", async () => {
  const board = templateFor("board", "wall", "Wall") ?? "";
  const root = makeRepo({ "processes/wall.board": board });
  const { store, repo } = contextFor(root);
  const read = await store.read(repo, "processes/wall.board");
  const broken = `${board}not a json line\n`;
  for (const lint of ["block", "warn"] as const) {
    const out = await store.save(repo, "processes/wall.board", {
      content: broken,
      baseVersion: read.baseVersion,
      lint,
    });
    assert.ok(!out.ok && "refused" in out, `board, lint ${lint}: saved`);
  }
  assert.equal(readFileSync(join(root, "processes/wall.board"), "utf8"), board);
});

test("a Wardley map keeps every line nobody edited: patchDSL over the canvas's canonical text", async () => {
  const disk = [
    "title Tea Shop",
    "// customer side",
    "anchor Business [0.95, 0.63]",
    "",
    "component Cup of Tea [0.79, 0.61]",
    "component Tea   [0.63, 0.81] // leaf",
    "Business->Cup of Tea",
    "Cup of Tea->Tea",
    "",
  ].join("\n");
  const root = makeRepo({ "processes/tea.owm": disk });
  const { store, repo } = contextFor(root);
  const read = await store.read(repo, "processes/tea.owm");
  // what the canvas sends after moving Tea: its canonical DSL, comments moved to the end
  const map = parseDSL(disk);
  assert.ok(map.elements.some((e) => e.label === "Tea"));
  const exported = serializeDSL({
    ...map,
    elements: map.elements.map((e) =>
      e.label === "Tea" ? { ...e, position: { visibility: 0.5, evolution: 0.9 } } : e,
    ),
  });
  assert.notEqual(exported.split("\n")[1], "// customer side", "precondition: the export reorders the comments");
  const out = await store.save(repo, "processes/tea.owm", {
    content: exported,
    baseVersion: read.baseVersion,
    lint: "warn",
  });
  assert.ok(out.ok);
  const after = readFileSync(join(root, "processes/tea.owm"), "utf8").split("\n");
  const before = disk.split("\n");
  assert.equal(after.length, before.length);
  const changed = before.flatMap((line, i) => (after[i] === line ? [] : [i]));
  assert.deepEqual(changed, [5], "only the moved component's line changes");
  assert.match(after[5] ?? "", /^component Tea \[0\.5, 0\.9\] \/\/ leaf$/);
  assert.equal(out.result.baseVersion, baseVersionOf(after.join("\n")));
  // "as-is" writes the text it is given
  const asIs = await store.save(repo, "processes/tea.owm", {
    content: exported,
    baseVersion: out.result.baseVersion,
    wardley: "as-is",
  });
  assert.ok(asIs.ok);
  assert.equal(readFileSync(join(root, "processes/tea.owm"), "utf8"), exported);
});

test("the size cap refuses before anything else, the file untouched", async () => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const { store, repo } = contextFor(root, { maxBytes: 64 });
  const out = await store.save(repo, PATH, { content: bpmnProcess("order", "Big"), baseVersion: "any" });
  assert.ok(!out.ok && "refused" in out);
  assert.equal(out.refused.code, "content/too-large");
  assert.equal(out.refused.status, 413);
  assert.equal(readFileSync(join(root, PATH), "utf8"), bpmnProcess());
});

test("check runs the gate without writing; version is null for a model that is gone", async () => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const { store, repo } = contextFor(root);
  const ok = await store.check(repo, PATH, { content: bpmnProcess("order", "Checked") });
  assert.equal(ok.ok, true);
  const refused = await store.check(repo, PATH, { content: "<bpmn:definitions>" });
  assert.equal(refused.ok, false);
  assert.equal(readFileSync(join(root, PATH), "utf8"), bpmnProcess());
  assert.equal(await store.version(repo, "processes/gone.bpmn"), null);
});

test("create writes a new file once and never replaces one", async () => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const { store, repo } = contextFor(root);
  const created = await store.create(repo, "processes/sub/new.bpmn", bpmnProcess("new", "New"));
  assert.ok(created.ok);
  assert.equal(created.file.baseVersion, baseVersionOf(readFileSync(join(root, "processes/sub/new.bpmn"), "utf8")));
  await assert.rejects(
    store.create(repo, PATH, bpmnProcess()),
    (e) => e instanceof Refusal && e.code === "path/exists",
  );
  const refused = await store.create(repo, "processes/bad.bpmn", "<bpmn:definitions>");
  assert.ok(!refused.ok);
  assert.throws(() => statSync(join(root, "processes/bad.bpmn")));
});

test('create with lint "warn" lands a file with validator errors and reports them; a board its reader refuses never', async () => {
  const root = makeRepo();
  const { store, repo } = contextFor(root);
  // a task without its shape: BPMNDI coverage is an ERROR (an import_model of a legacy file)
  const undrawn = bpmnProcess("order", "Order", '\n    <bpmn:task id="Task_2" name="Ship order" />');
  const blocked = await store.create(repo, "processes/blocked.bpmn", undrawn);
  assert.ok(!blocked.ok && (blocked.findings ?? []).some((f) => f.severity === "ERROR"), "block: refused");
  assert.throws(() => statSync(join(root, "processes/blocked.bpmn")));
  const warned = await store.create(repo, "processes/warned.bpmn", undrawn, { lint: "warn" });
  assert.ok(warned.ok, "warn: created");
  assert.ok(
    warned.findings.some((f) => f.severity === "ERROR"),
    "warn: the errors reported",
  );
  assert.equal(readFileSync(join(root, "processes/warned.bpmn"), "utf8"), undrawn);
  const board = `${templateFor("board", "wall", "Wall") ?? ""}not a json line\n`;
  for (const lint of ["block", "warn"] as const) {
    const out = await store.create(repo, "processes/wall.board", board, { lint });
    assert.ok(!out.ok && out.refused.code === "content/invalid-model", `board, lint ${lint}: created`);
    assert.throws(() => statSync(join(root, "processes/wall.board")), `board, lint ${lint}: on disk`);
  }
});

test("two processes saving over one token: exactly one wins, the other gets the conflict", async (t) => {
  const contenders = await startContenders(2);
  t.after(() => contenders.stop());
  const root = makeRepo({ [PATH]: bpmnProcess() });
  let base = baseVersionOf(bpmnProcess());
  for (let round = 0; round < 30; round++) {
    const texts = [bpmnProcess("order", `A${round}`), bpmnProcess("order", `B${round}`)];
    const reports = await contenders.round(
      texts.map((content) => ({ kind: "save", round, root, path: PATH, content, baseVersion: base }) as const),
    );
    const won = reports.flatMap((r, i) => (r.kind === "save" && r.ok ? [i] : []));
    const conflicts = reports.filter((r) => r.kind === "save" && r.conflict);
    assert.equal(won.length, 1, `round ${round}: winners`);
    assert.equal(conflicts.length, 1, `round ${round}: conflicts`);
    const winner = won[0] ?? 0;
    const disk = readFileSync(join(root, PATH), "utf8");
    assert.equal(disk, texts[winner], `round ${round}: the winner's text is on disk`);
    const report = reports[winner];
    assert.ok(report?.kind === "save" && report.baseVersion === baseVersionOf(disk), `round ${round}: token`);
    base = baseVersionOf(disk);
  }
  assert.deepEqual(leftovers(join(root, "processes")), []);
});

// ── Windows: another program holds the file (docs/local-designiq-design.md#windows) ──

const BUSY_TEXT = `${PATH} is open in another program, which keeps Windows from replacing it; close it or wait a moment, then save again.`;

test("on Windows a save retries a rename another program refuses, and says content/busy when it keeps refusing", async (t) => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const { store, repo } = contextFor(root, { platform: "win32" });
  // an editor or a virus scan holds the file for a moment: two refusals, then the rename goes through
  const brief = fault(fsp, "rename", (n) => (n <= 2 ? "EPERM" : undefined), { promises: true });
  t.after(() => brief.restore());
  const read = await store.read(repo, PATH);
  const next = bpmnProcess("order", "Saved past the hold");
  const out = await store.save(repo, PATH, { content: next, baseVersion: read.baseVersion });
  brief.restore();
  assert.equal(out.ok, true, "saved");
  assert.equal(brief.calls(), 3, "two refused renames, the third done");
  assert.equal(readFileSync(join(root, PATH), "utf8"), next);

  // held past the retries: content/busy, in the server's words with the caller's path, and its facts
  const held = fault(fsp, "rename", () => "EBUSY", { promises: true });
  t.after(() => held.restore());
  await assert.rejects(
    store.save(repo, PATH, { content: bpmnProcess("order", "Held"), baseVersion: baseVersionOf(next) }),
    (e) => {
      assert.ok(e instanceof Refusal, "a Refusal");
      assert.equal(e.code, "content/busy");
      assert.equal(e.message, BUSY_TEXT);
      assert.deepEqual(e.facts, { path: PATH, attempts: 7, errno: "EBUSY", waitedMs: 1575 });
      return true;
    },
  );
  held.restore();
  assert.equal(held.calls(), 7, "the first rename and six retries");
  assert.equal(readFileSync(join(root, PATH), "utf8"), next, "the file as it was");
  assert.deepEqual(leftovers(join(root, "processes")), [], "no temp file or lock left");
});

test("on Windows a holder that denies reading too: the save waits for it, then says content/busy, never a raw errno", async (t) => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const { store, repo } = contextFor(root, { platform: "win32" });
  const target = realpathSync.native(join(root, PATH));
  const read = await store.read(repo, PATH);
  const isTarget = (args: unknown[]): boolean => args[0] === target;
  const refusedAsBusy = (e: unknown): boolean => {
    assert.ok(e instanceof Refusal, `a Refusal, not ${String(e)}`);
    assert.equal(e.code, "content/busy");
    assert.equal(e.message, BUSY_TEXT);
    assert.deepEqual(e.facts, { path: PATH, attempts: 7, errno: "EBUSY", waitedMs: 1575 });
    return true;
  };

  // held from the start without sharing reading (a sharing violation is EBUSY): the read inside the lock waits
  const held = fault(fs, "readFileSync", (_n, args) => (isTarget(args) ? "EBUSY" : undefined));
  t.after(() => held.restore());
  await assert.rejects(
    store.save(repo, PATH, { content: bpmnProcess("order", "Mine"), baseVersion: read.baseVersion }),
    refusedAsBusy,
  );
  held.restore();
  assert.equal(held.args().filter(isTarget).length, 7, "the first read and six more");
  assert.equal(readFileSync(join(root, PATH), "utf8"), bpmnProcess(), "the file as it was");
  assert.deepEqual(leftovers(join(root, "processes")), []);

  // let go within the wait: two refused reads, then the save goes through
  let reads = 0;
  const brief = fault(fs, "readFileSync", (_n, args) => (isTarget(args) && reads++ < 2 ? "EBUSY" : undefined));
  t.after(() => brief.restore());
  const next = bpmnProcess("order", "Saved past the hold");
  const out = await store.save(repo, PATH, { content: next, baseVersion: read.baseVersion });
  brief.restore();
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(readFileSync(join(root, PATH), "utf8"), next);

  // the holder comes while the save runs: the rename is refused, and so is the check before each retry
  let renames = 0;
  const rename = fault(fsp, "rename", () => (renames++, "EBUSY"), { promises: true });
  const check = fault(fs, "readFileSync", (_n, args) => (isTarget(args) && renames > 0 ? "EBUSY" : undefined));
  t.after(() => {
    rename.restore();
    check.restore();
  });
  await assert.rejects(
    store.save(repo, PATH, { content: bpmnProcess("order", "Held"), baseVersion: baseVersionOf(next) }),
    refusedAsBusy,
  );
  rename.restore();
  check.restore();
  assert.equal(renames, 1, "no rename after a check that did not pass");
  assert.equal(readFileSync(join(root, PATH), "utf8"), next, "the file as it was");
  assert.deepEqual(leftovers(join(root, "processes")), []);
});

test("on Windows a folder that refuses every new file (Controlled folder access) is no other designIQ process", async (t) => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const { store, repo } = contextFor(root, { platform: "win32", lock: { waitMs: 200 } });
  const read = await store.read(repo, PATH);
  // CFA refuses an app it does not know every new file in Documents or Desktop, the lock file first
  const denied = fault(fs, "openSync", (_n, args) => (String(args[1]).includes("x") ? "EPERM" : undefined));
  t.after(() => denied.restore());
  await assert.rejects(
    store.save(repo, PATH, { content: bpmnProcess("order", "Mine"), baseVersion: read.baseVersion }),
    (e) => {
      assert.ok(e instanceof Refusal, String(e));
      assert.equal(e.code, "content/locked-out");
      assert.match(
        e.message,
        /^processes\/order\.bpmn cannot be saved: Windows refused to create a file in its folder/,
      );
      assert.deepEqual(e.facts, { path: PATH, errno: "EPERM" });
      return true;
    },
  );
  denied.restore();
  assert.equal(readFileSync(join(root, PATH), "utf8"), bpmnProcess(), "the file as it was");
  assert.deepEqual(leftovers(join(root, "processes")), []);
});

test("elsewhere a refused rename is no busy file: it is thrown after one try, as it is", async (t) => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const { store, repo } = contextFor(root, { platform: "linux" });
  const read = await store.read(repo, PATH);
  const refused = fault(fsp, "rename", () => "EPERM", { promises: true });
  t.after(() => refused.restore());
  await assert.rejects(
    store.save(repo, PATH, { content: bpmnProcess("order", "Mine"), baseVersion: read.baseVersion }),
    (e) => (e as NodeJS.ErrnoException).code === "EPERM" && !(e instanceof Refusal),
  );
  refused.restore();
  assert.equal(refused.calls(), 1);
  assert.equal(readFileSync(join(root, PATH), "utf8"), bpmnProcess());
});

test("a store handed a gate runs every content check through it: save, check and create, with path, lint and refs", async () => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const calls: { path: string; lint: string | undefined; folder: string | undefined }[] = [];
  const gate: NonNullable<FileStoreOptions["gate"]> = async (text, request) => {
    calls.push({ path: request.path, lint: request.lint, folder: (await request.refs()).modelsFolder });
    return contentGate(text, { ...request, codec: docCodecForPath(request.path) });
  };
  const { store, repo } = contextFor(root, { gate });
  const read = await store.read(repo, PATH);
  assert.equal((await store.check(repo, PATH, { content: bpmnProcess("order", "Checked") })).ok, true);
  const saved = await store.save(repo, PATH, {
    content: bpmnProcess("order", "Saved"),
    baseVersion: read.baseVersion,
    lint: "warn",
  });
  assert.equal(saved.ok, true);
  assert.equal((await store.create(repo, "processes/new.bpmn", bpmnProcess("new", "New"))).ok, true);
  assert.deepEqual(calls, [
    { path: PATH, lint: "block", folder: "processes" },
    { path: PATH, lint: "warn", folder: "processes" },
    { path: "processes/new.bpmn", lint: "block", folder: "processes" },
  ]);

  // the gate's refusal is the store's, and the file stays as it was
  const refused = { ok: false as const, code: "content/invalid-model", status: 422, message: "the gate refused it" };
  const refusing = contextFor(root, { gate: async () => refused });
  const now = await refusing.store.read(refusing.repo, PATH);
  const out = await refusing.store.save(refusing.repo, PATH, {
    content: bpmnProcess("order", "Refused"),
    baseVersion: now.baseVersion,
  });
  assert.deepEqual(out, { ok: false, refused });
  assert.equal(readFileSync(join(root, PATH), "utf8"), bpmnProcess("order", "Saved"));
});

/** content-core's gate after `wait`: as designIQ local's worker answers while it runs other work first */
function waitingGate(wait: Promise<void>, calls: string[]): NonNullable<FileStoreOptions["gate"]> {
  return async (text, request) => {
    calls.push(text);
    await wait;
    return contentGate(text, { ...request, codec: docCodecForPath(request.path) });
  };
}

test("a save's content checks run before the file's lock: a second save meanwhile is a conflict, never content/locked", async () => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  let release!: () => void;
  const calls: string[] = [];
  // both gates wait longer than a saver waits for the lock (200 ms here, 3 s in the server)
  const { store, repo } = contextFor(root, {
    gate: waitingGate(new Promise((resolve) => (release = resolve)), calls),
    lock: { waitMs: 200 },
  });
  const read = await store.read(repo, PATH);
  const saves = ["One", "Two"].map((name) =>
    store.save(repo, PATH, { content: bpmnProcess("order", name), baseVersion: read.baseVersion }).catch((e) => e),
  );
  await new Promise((resolve) => setTimeout(resolve, 600));
  const waiting = calls.length;
  release();
  const outcomes = await Promise.all(saves);
  for (const out of outcomes) {
    assert.ok(!(out instanceof Refusal), `a save is no refusal: ${out instanceof Refusal ? out.code : ""}`);
  }
  assert.equal(waiting, 2, "both saves were in their checks at once");
  const won = outcomes.filter((o) => o.ok === true);
  const lost = outcomes.filter((o) => o.ok === false);
  assert.equal(won.length, 1, "one save is written");
  assert.equal(lost.length, 1, "the other one is not");
  assert.equal(lost[0].conflict?.path, PATH, "it is a conflict");
  const disk = readFileSync(join(root, PATH), "utf8");
  assert.equal(won[0].result.baseVersion, baseVersionOf(disk), "the winner's version is the disk's");
  assert.equal(lost[0].conflict.baseVersion, baseVersionOf(disk), "the conflict names what is on disk");
  assert.deepEqual(leftovers(join(root, "processes")), []);
});

test("a file changed back to the caller's base during the checks is checked again inside the lock, as it is now", async () => {
  // LF on disk while the checks run, then the CRLF text the caller's baseVersion names: the save keeps CRLF
  const crlf = bpmnProcess().replace(/\n/g, "\r\n");
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const calls: string[] = [];
  let changed = false;
  const gate = waitingGate(Promise.resolve(), calls);
  const { store, repo } = contextFor(root, {
    gate: async (text, request) => {
      if (!changed) {
        changed = true;
        writeFileSync(join(root, PATH), crlf);
      }
      return gate(text, request);
    },
  });
  const next = bpmnProcess("order", "Next");
  const out = await store.save(repo, PATH, { content: next, baseVersion: baseVersionOf(crlf) });
  assert.equal(out.ok, true, "saved");
  assert.equal(readFileSync(join(root, PATH), "utf8"), next.replace(/\n/g, "\r\n"), "in the file's CRLF of now");
  assert.deepEqual(
    calls.map((c) => c.includes("\r\n")),
    [false, true],
    "checked on the LF text, then again on the CRLF one",
  );
});
