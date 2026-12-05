/**
 * The lock of one file across designIQ processes (src/adapters/fs/lock.ts,
 * docs/local-designiq-design.md#lock): a held lock makes a saver wait and then
 * refuse, a stale lock (old, or of a process that is gone) is taken over, and two
 * processes that both find one stale lock never hold it at once: exactly one wins.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";

import { LOCK_SUFFIX, lockPathFor, withFileLock } from "../src/adapters/fs/lock.ts";
import { Refusal } from "../src/domain/refusal.ts";
import { startContenders } from "./contenders.ts";
import { fault } from "./fs-fault.ts";
import { tempDir } from "./temp-dir.ts";

const SHOWN = "processes/order.bpmn";

function target(): string {
  const file = join(tempDir("designiq-lock-"), "order.bpmn");
  writeFileSync(file, "x");
  return file;
}

/** a lock file as another process leaves it, `ageMs` old */
function plantLock(file: string, owner: { pid: number; host?: string; nonce?: string } | string, ageMs = 0): void {
  const lock = lockPathFor(file);
  writeFileSync(
    lock,
    typeof owner === "string"
      ? owner
      : JSON.stringify({ host: hostname(), nonce: "planted0001", start: new Date().toISOString(), ...owner }),
  );
  if (ageMs > 0) {
    const t = new Date(Date.now() - ageMs);
    utimesSync(lock, t, t);
  }
}

/** a pid that is surely gone: a child that has exited */
function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
  return Number(child.stdout);
}

test("a held lock makes the next saver wait, and refuse when it is not released in time", async () => {
  const file = target();
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  const first = withFileLock(file, SHOWN, () => held);
  await assert.rejects(
    withFileLock(file, SHOWN, async () => "second", { waitMs: 100 }),
    (e) =>
      e instanceof Refusal &&
      e.code === "content/locked" &&
      e.message === "processes/order.bpmn is being saved by another designIQ process; try again.",
  );
  const waiting = withFileLock(file, SHOWN, async () => "third", { waitMs: 2000 });
  setTimeout(release, 50);
  assert.equal(await waiting, "third");
  await first;
  assert.equal(existsSync(lockPathFor(file)), false, "the lock is removed on release");
});

test("the lock is released when the work throws", async () => {
  const file = target();
  await assert.rejects(
    withFileLock(file, SHOWN, async () => {
      throw new Error("boom");
    }),
    /boom/,
  );
  assert.equal(existsSync(lockPathFor(file)), false);
});

test("a lock older than the stale age is taken over, even of a live process", async () => {
  const file = target();
  plantLock(file, { pid: process.pid }, 20_000);
  assert.equal(await withFileLock(file, SHOWN, async () => "mine", { waitMs: 200 }), "mine");
  assert.equal(existsSync(lockPathFor(file)), false);
});

test("a fresh lock of a process of this host that is gone is taken over at once", async () => {
  const file = target();
  plantLock(file, { pid: deadPid() });
  assert.equal(await withFileLock(file, SHOWN, async () => "mine", { waitMs: 200 }), "mine");
});

test("a fresh lock of a live process, of another host, or that holds no owner yet is respected", async () => {
  for (const [what, owner] of [
    ["live process", { pid: process.pid }],
    ["other host", { pid: deadPid(), host: "another-host.example" }],
    ["no owner yet", ""],
  ] as const) {
    const file = target();
    plantLock(file, owner);
    await assert.rejects(
      withFileLock(file, SHOWN, async () => "mine", { waitMs: 100 }),
      (e) => e instanceof Refusal && e.code === "content/locked",
      what,
    );
    assert.ok(existsSync(lockPathFor(file)), `${what}: the lock is kept`);
  }
});

test("a garbage lock goes stale by age", async () => {
  const file = target();
  plantLock(file, "not json", 20_000);
  assert.equal(await withFileLock(file, SHOWN, async () => "mine", { waitMs: 200 }), "mine");
});

test("a takeover marker left by a crashed waiter goes stale too; a fresh one holds the takeover off", async () => {
  const fresh = target();
  plantLock(fresh, { pid: process.pid, nonce: "planted0001" }, 20_000);
  writeFileSync(join(fresh, "..", ".designiq-takeover-planted0001.designiq-lock"), "{}");
  await assert.rejects(
    withFileLock(fresh, SHOWN, async () => "mine", { waitMs: 100 }),
    (e) => e instanceof Refusal && e.code === "content/locked",
  );
  const crashed = target();
  plantLock(crashed, { pid: process.pid, nonce: "planted0001" }, 20_000);
  const marker = join(crashed, "..", ".designiq-takeover-planted0001.designiq-lock");
  writeFileSync(marker, "{}");
  const t = new Date(Date.now() - 20_000);
  utimesSync(marker, t, t);
  assert.equal(await withFileLock(crashed, SHOWN, async () => "mine", { waitMs: 500 }), "mine");
  assert.equal(existsSync(marker), false);
});

test("the holder refreshes its lock, and leaves a lock that is no longer its own", async () => {
  const file = target();
  const lock = lockPathFor(file);
  await withFileLock(
    file,
    SHOWN,
    async () => {
      const t = new Date(Date.now() - 5000);
      utimesSync(lock, t, t);
      await new Promise((done) => setTimeout(done, 120));
      assert.ok(Date.now() - statSync(lock).mtimeMs < 1000, "the lock was refreshed");
      // someone took it over meanwhile
      writeFileSync(lock, JSON.stringify({ pid: process.pid, host: hostname(), nonce: "someoneelse" }));
    },
    { refreshMs: 20 },
  );
  assert.equal(JSON.parse(readFileSync(lock, "utf8")).nonce, "someoneelse");
});

test("two processes that find one stale lock: exactly one wins, never both at once", async (t) => {
  const contenders = await startContenders(2);
  t.after(() => contenders.stop());
  const rounds = 8;
  for (let round = 0; round < rounds; round++) {
    const file = target();
    plantLock(file, { pid: process.pid, nonce: `stale${round}` }, 20_000);
    const task = { kind: "lock", round, file, holdMs: 400, waitMs: 100 } as const;
    const reports = await contenders.round([task, task]);
    const won = reports.filter((r) => r.kind === "lock" && r.won);
    const lost = reports.filter((r) => r.kind === "lock" && !r.won);
    assert.equal(won.length, 1, `round ${round}: winners`);
    assert.equal(lost.length, 1, `round ${round}: refused`);
    assert.ok(
      won.every((r) => r.kind === "lock" && r.won && !r.overlap),
      `round ${round}: overlap`,
    );
    assert.ok(
      lost.every((r) => r.kind === "lock" && !r.won && r.code === "content/locked"),
      `round ${round}`,
    );
    assert.equal(existsSync(lockPathFor(file)), false, `round ${round}: lock left behind`);
  }
});

test("three processes queuing on one stale lock each get it in turn, one at a time", async (t) => {
  const contenders = await startContenders(3);
  t.after(() => contenders.stop());
  const file = target();
  plantLock(file, { pid: deadPid(), nonce: "stalequeue" });
  const task = { kind: "lock", round: 0, file, holdMs: 60, waitMs: 3000 } as const;
  const reports = await contenders.round([task, task, task]);
  assert.ok(
    reports.every((r) => r.kind === "lock" && r.won && !r.overlap),
    "every contender held the lock alone",
  );
});

/**
 * withFileLock on `file` in a child process, as a save does, with a timer armed:
 * a lock loop that never yields would starve the timer and run until the kill.
 */
function lockInChild(file: string, waitMs: number): { status: number | null; out: string } {
  const lockModule = new URL("../src/adapters/fs/lock.ts", import.meta.url).href;
  const script = `
    import { withFileLock } from ${JSON.stringify(lockModule)};
    let ticked = false;
    setTimeout(() => { ticked = true; }, 50);
    try {
      await withFileLock(${JSON.stringify(file)}, "processes/notes.md", async () => "saved", { waitMs: ${waitMs} });
      console.log("saved", ticked);
    } catch (e) {
      console.log(e.code ?? e.message, ticked);
    }
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    timeout: 8000,
  });
  return { status: child.status, out: child.stdout.trim() };
}

test("a symlink or a folder at the lock path is refused, never spun on (a cloned repository can hold one)", () => {
  const dangling = target();
  symlinkSync(join(dirname(dangling), "nowhere"), lockPathFor(dangling));
  const folder = target();
  const lockDir = lockPathFor(folder);
  mkdirSync(join(lockDir, "inner"), { recursive: true });
  const t = new Date(Date.now() - 20_000);
  utimesSync(lockDir, t, t);
  for (const [what, file] of [
    ["dangling symlink", dangling],
    ["old folder", folder],
  ] as const) {
    const run = lockInChild(file, 300);
    assert.equal(run.status, 0, `${what}: the save returned (no busy loop until the kill)`);
    assert.match(run.out, /^content\/locked /, what);
    assert.ok(existsSync(lockPathFor(file)) || what === "dangling symlink", `${what}: left alone`);
  }
  assert.equal(existsSync(join(dirname(dangling), "nowhere")), false, "nothing was created where the symlink leads");
});

test("the lock never opens a path where something is: Windows' create follows a dangling symlink and makes its target", async (t) => {
  // O_EXCL refuses a dangling symlink on POSIX, but Windows' CREATE_NEW follows it and creates the file it names,
  // wherever that is; a cloned repository can bring such a symlink at the lock path or at a takeover marker's path
  const file = target();
  const lock = lockPathFor(file);
  const elsewhere = join(tempDir("designiq-lock-elsewhere-"), "created-through-the-link");
  symlinkSync(elsewhere, lock);
  const opens = fault(fs, "openSync", () => undefined);
  t.after(() => opens.restore());
  for (const platform of ["win32", "linux", "darwin"]) {
    await assert.rejects(
      withFileLock(file, SHOWN, async () => assert.fail("never held"), { platform, waitMs: 200 }),
      (e) =>
        e instanceof Refusal && e.code === "content/locked" && /holds something designIQ did not write/.test(e.message),
      platform,
    );
  }
  assert.deepEqual(
    opens.args().filter((a) => a[0] === lock),
    [],
    "the lock path was never opened",
  );

  // a stale lock of another process, and a dangling symlink where its takeover marker goes
  const other = target();
  plantLock(other, { pid: deadPid() }, 20_000);
  const marker = join(dirname(lockPathFor(other)), `.designiq-takeover-planted0001${LOCK_SUFFIX}`);
  const elsewhere2 = join(tempDir("designiq-lock-elsewhere-"), "marker-through-the-link");
  symlinkSync(elsewhere2, marker);
  await assert.rejects(
    withFileLock(other, SHOWN, async () => assert.fail("never held"), { platform: "win32", waitMs: 200 }),
    (e) => e instanceof Refusal && e.code === "content/locked",
  );
  opens.restore();
  assert.deepEqual(
    opens.args().filter((a) => a[0] === marker),
    [],
    "the marker path was never opened",
  );
  assert.equal(existsSync(elsewhere), false, "nothing was created where the lock's symlink leads");
  assert.equal(existsSync(elsewhere2), false, "nothing was created where the marker's symlink leads");
});

test("the lock name has a fixed length: a model whose name is 250 bytes long can be saved", async () => {
  const dir = tempDir("designiq-lock-long-");
  const file = join(dir, `${"n".repeat(247)}.md`);
  writeFileSync(file, "x");
  assert.equal(basename(file).length, 250);
  assert.ok(basename(lockPathFor(file)).length <= 40, "the lock name does not grow with the file name");
  assert.equal(await withFileLock(file, SHOWN, async () => "saved"), "saved");
  assert.equal(existsSync(lockPathFor(file)), false);
  assert.notEqual(lockPathFor(join(dir, "a.md")), lockPathFor(join(dir, "b.md")), "two files, two locks");
});

// ── Windows: a lock file being deleted, or held by a virus scan ──

test("on Windows a create refused with EPERM, EACCES or EBUSY counts as held: the saver waits, then takes the lock", async (t) => {
  const file = target();
  const lock = lockPathFor(file);
  // a lock file another process just deleted stays "delete pending" while a scanner holds it: a new one is refused
  const codes = ["EPERM", "EACCES", "EBUSY"];
  const held = fault(fs, "openSync", (n, args) => (args[0] === lock && n <= 3 ? codes[n - 1] : undefined));
  t.after(() => held.restore());
  let ran = false;
  await withFileLock(
    file,
    SHOWN,
    async () => {
      ran = true;
      assert.ok(existsSync(lock), "the lock is held while fn runs");
    },
    { platform: "win32" },
  );
  held.restore();
  assert.equal(ran, true, "the lock was taken");
  assert.equal(held.calls(), 4, "three refused creates, then the lock");
  assert.equal(existsSync(lock), false, "released");

  // refused until the deadline while a lock file is there (a scan holds it): the refusal of a held lock, never a raw errno
  plantLock(file, { pid: process.pid });
  const forever = fault(fs, "openSync", (_n, args) => (args[0] === lock ? "EPERM" : undefined));
  t.after(() => forever.restore());
  const started = Date.now();
  await assert.rejects(
    withFileLock(file, SHOWN, async () => assert.fail("never held"), { platform: "win32", waitMs: 200 }),
    (e) =>
      e instanceof Refusal &&
      e.code === "content/locked" &&
      e.message === `${SHOWN} is being saved by another designIQ process; try again.`,
  );
  forever.restore();
  assert.ok(Date.now() - started >= 200, "it waited until the deadline");
});

test("on Windows a create refused until the deadline with no lock file there is no other designIQ process: content/locked-out", async (t) => {
  const file = target();
  const lock = lockPathFor(file);
  // Controlled folder access, or a folder whose permissions deny creating files: every new file is refused, at once
  // and for good, and there is no lock file another process holds
  for (const errno of ["EPERM", "EACCES"]) {
    const denied = fault(fs, "openSync", (_n, args) => (args[0] === lock ? errno : undefined));
    t.after(() => denied.restore());
    const started = Date.now();
    await assert.rejects(
      withFileLock(file, SHOWN, async () => assert.fail("never held"), { platform: "win32", waitMs: 200 }),
      (e) => {
        assert.ok(e instanceof Refusal, String(e));
        assert.equal(e.code, "content/locked-out");
        assert.equal(
          e.message,
          `${SHOWN} cannot be saved: Windows refused to create a file in its folder (${errno}), so designIQ could ` +
            "not take the file's lock. Controlled folder access (Windows Security) or the folder's permissions can do " +
            "that; allow the app there or use another folder, then save again.",
        );
        assert.doesNotMatch(e.message, /another designIQ process/);
        assert.deepEqual(e.facts, { path: SHOWN, errno });
        return true;
      },
    );
    denied.restore();
    assert.ok(Date.now() - started >= 200, `${errno}: it waited until the deadline (a scan lets go within it)`);
    assert.equal(existsSync(lock), false, `${errno}: no lock file was left`);
  }
});

test("on Windows the release waits out a scan that holds the lock file, so the next save of this process is not refused", async (t) => {
  const file = target();
  const lock = lockPathFor(file);
  // a virus scan opens the lock file just written; its removal is refused twice, then goes through
  const scan = fault(fs, "unlinkSync", (n, args) => (args[0] === lock && n <= 2 ? "EPERM" : undefined));
  t.after(() => scan.restore());
  assert.equal(await withFileLock(file, SHOWN, async () => "first", { platform: "win32", waitMs: 200 }), "first");
  scan.restore();
  assert.equal(scan.args().filter((a) => a[0] === lock).length, 3, "two refused removals, then the lock went");
  assert.equal(existsSync(lock), false, "released");
  assert.equal(await withFileLock(file, SHOWN, async () => "second", { platform: "win32", waitMs: 200 }), "second");

  // a stale lock taken over: the takeover marker's removal waits out a scan the same way, so no marker stays to
  // hold off the next takeover of a lock with that identity for the 10 s until it is stale
  plantLock(file, { pid: deadPid() });
  const marker = join(dirname(lock), `.designiq-takeover-planted0001${LOCK_SUFFIX}`);
  let markerRemovals = 0;
  const held = fault(fs, "unlinkSync", (_n, args) =>
    args[0] === marker && markerRemovals++ === 0 ? "EBUSY" : undefined,
  );
  t.after(() => held.restore());
  assert.equal(await withFileLock(file, SHOWN, async () => "third", { platform: "win32", waitMs: 200 }), "third");
  held.restore();
  assert.equal(markerRemovals, 2, "one refused removal of the marker, then it went");
  assert.equal(existsSync(marker), false, "no takeover marker left");
  assert.equal(existsSync(lock), false, "released");
});

test("elsewhere an EPERM on the lock's create is no held lock: it reaches the caller as it is", async (t) => {
  const file = target();
  const lock = lockPathFor(file);
  const refused = fault(fs, "openSync", (_n, args) => (args[0] === lock ? "EPERM" : undefined));
  t.after(() => refused.restore());
  await assert.rejects(
    withFileLock(file, SHOWN, async () => assert.fail("never held"), { platform: "linux" }),
    (e) => (e as NodeJS.ErrnoException).code === "EPERM",
  );
  refused.restore();
  assert.equal(refused.calls(), 1);
});
