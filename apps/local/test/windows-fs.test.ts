/**
 * The write path on a real Windows file system (win32 only; skipped elsewhere, where
 * the injected-platform tests in write-path, lock, create-file, widget-key and
 * recents cover the same branches): another program holds a model the way Explorer's
 * preview, an editor or a virus scan does ([IO.File]::Open with FileShare.Read in a
 * PowerShell child; with FileShare.None it denies reading too), and a save waits for
 * it and succeeds once it is let go, or says content/busy when it stays held past
 * the wait; a created model takes 20 saves at
 * once after its create (a temp file a scan still holds would leave a second link).
 * Two processes on one lock: race.test.ts, which test:portable runs here too.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { mock, test } from "node:test";

import { Refusal } from "../src/domain/refusal.ts";
import { bpmnProcess, contextFor, makeRepo } from "./fixtures.ts";

const SKIP = process.platform === "win32" ? false : "Windows only: a file another program holds is a Windows thing";
const PATH = "processes/order.bpmn";

/** the files of a folder the write path leaves behind: temp files and locks */
function leftovers(dir: string): string[] {
  return readdirSync(dir).filter((n) => n.includes(".designiq-") || n.startsWith(".designiq"));
}

/**
 * A PowerShell child that opens `file` for reading, sharing `share` (read access by default, as Explorer's preview
 * does; "None" denies reading too); resolves once it holds it. It lets go after `ms`, or, with "until-told", when a
 * line arrives on its stdin (or stdin ends).
 */
async function hold(file: string, ms: number | "until-told", share: "Read" | "None" = "Read"): Promise<ChildProcess> {
  const wait =
    ms === "until-told" ? "$null = [Console]::In.ReadLine()" : "Start-Sleep -Milliseconds ([int]$env:HOLD_MS)";
  const script =
    "$f = [IO.File]::Open($env:HOLD_PATH, 'Open', 'Read', $env:HOLD_SHARE); [Console]::Out.WriteLine('held'); " +
    `[Console]::Out.Flush(); ${wait}; $f.Close()`;
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env: { ...process.env, HOLD_PATH: file, HOLD_MS: String(ms), HOLD_SHARE: share },
    stdio: [ms === "until-told" ? "pipe" : "ignore", "pipe", "inherit"],
    windowsHide: true,
  });
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`the holder ended before it held the file (exit ${code})`)));
    child.stdout?.on("data", (d: Buffer) => {
      if (String(d).includes("held")) resolve();
    });
  });
  return child;
}

const ended = (child: ChildProcess): Promise<void> =>
  child.exitCode !== null ? Promise.resolve() : new Promise((resolve) => child.once("exit", () => resolve()));

test("a save waits while another program holds the model and succeeds once it is let go", { skip: SKIP }, async (t) => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const { store, repo } = contextFor(root);
  const read = await store.read(repo, PATH);
  const holder = await hold(join(root, PATH), "until-told");
  // every rename's outcome; the holder lets go once Windows has refused one, so the wait is what saves
  const refused: string[] = [];
  const rename = fsp.rename;
  const spy = mock.method(fsp, "rename", async (from: string, to: string) => {
    try {
      return await rename(from, to);
    } catch (e) {
      refused.push(String((e as NodeJS.ErrnoException).code));
      if (refused.length === 1) holder.stdin?.end("go\n");
      throw e;
    }
  });
  syncBuiltinESMExports();
  t.after(() => {
    spy.mock.restore();
    syncBuiltinESMExports();
  });
  try {
    const next = bpmnProcess("order", "Order handling");
    const out = await store.save(repo, PATH, { content: next, baseVersion: read.baseVersion });
    assert.ok(out.ok, JSON.stringify(out));
    assert.equal(readFileSync(join(root, PATH), "utf8"), next);
    assert.ok(refused.length >= 1, "Windows refused the rename while the file was held");
    assert.ok(
      refused.every((code) => ["EPERM", "EACCES", "EBUSY"].includes(code)),
      `only the refusals of a held file: ${refused.join(", ")}`,
    );
    assert.equal(spy.mock.callCount(), refused.length + 1, "then one rename went through");
  } finally {
    holder.stdin?.end();
    await ended(holder);
    spy.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(leftovers(join(root, "processes")), []);
});

test(
  "a model held past the wait is refused as content/busy, untouched, and saved once it is let go",
  { skip: SKIP },
  async () => {
    const root = makeRepo({ [PATH]: bpmnProcess() });
    const { store, repo } = contextFor(root);
    const read = await store.read(repo, PATH);
    const next = bpmnProcess("order", "Order handling");
    const holder = await hold(join(root, PATH), 4000);
    try {
      await assert.rejects(
        store.save(repo, PATH, { content: next, baseVersion: read.baseVersion }),
        (e) =>
          e instanceof Refusal &&
          e.code === "content/busy" &&
          e.message.startsWith(`${PATH} is open in another program, which keeps Windows from replacing it`) &&
          e.facts?.path === PATH &&
          e.facts?.attempts === 7,
      );
      assert.equal(readFileSync(join(root, PATH), "utf8"), read.content, "the file stays as it was");
    } finally {
      await ended(holder);
    }
    assert.deepEqual(leftovers(join(root, "processes")), []);
    const again = await store.save(repo, PATH, { content: next, baseVersion: read.baseVersion });
    assert.ok(again.ok, "the same save once the file is let go");
  },
);

test(
  "a holder that denies reading too: the save waits, says content/busy, and saves once it is let go",
  { skip: SKIP },
  async () => {
    const root = makeRepo({ [PATH]: bpmnProcess() });
    const { store, repo } = contextFor(root);
    const read = await store.read(repo, PATH);
    const next = bpmnProcess("order", "Order handling");
    const holder = await hold(join(root, PATH), 4000, "None");
    try {
      await assert.rejects(
        store.save(repo, PATH, { content: next, baseVersion: read.baseVersion }),
        (e) => e instanceof Refusal && e.code === "content/busy" && e.facts?.path === PATH && e.facts?.attempts === 7,
      );
    } finally {
      await ended(holder);
    }
    assert.equal(readFileSync(join(root, PATH), "utf8"), read.content, "the file stays as it was");
    assert.deepEqual(leftovers(join(root, "processes")), []);
    const again = await store.save(repo, PATH, { content: next, baseVersion: read.baseVersion });
    assert.ok(again.ok, "the same save once the file is let go");
  },
);

test("a created model takes 20 saves right after its create", { skip: SKIP }, async () => {
  const root = makeRepo({});
  const { store, repo } = contextFor(root);
  const created = await store.create(repo, "processes/new.bpmn", bpmnProcess("new", "New"));
  assert.ok(created.ok, JSON.stringify(created));
  let version = created.file.baseVersion;
  for (let i = 0; i < 20; i++) {
    const out = await store.save(repo, "processes/new.bpmn", {
      content: bpmnProcess("new", `New ${i}`),
      baseVersion: version,
    });
    assert.ok(out.ok, `save ${i}: ${JSON.stringify(out)}`);
    version = out.result.baseVersion;
  }
  assert.deepEqual(leftovers(join(root, "processes")), []);
});
