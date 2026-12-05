/**
 * The write path on a real Windows file system (win32 only; skipped elsewhere, where
 * the injected-platform tests in write-path, lock, create-file, widget-key and
 * recents cover the same branches): another program holds a model the way Explorer's
 * preview, an editor or a virus scan does ([IO.File]::Open with FileShare.Read in a
 * PowerShell child), and a save waits for it and succeeds once it is let go, or says
 * content/busy when it stays held past the wait; a created model takes 20 saves at
 * once after its create (a temp file a scan still holds would leave a second link).
 * Two processes on one lock: race.test.ts, which test:portable runs here too.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { Refusal } from "../src/domain/refusal.ts";
import { bpmnProcess, contextFor, makeRepo } from "./fixtures.ts";

const SKIP = process.platform === "win32" ? false : "Windows only: a file another program holds is a Windows thing";
const PATH = "processes/order.bpmn";

/** the files of a folder the write path leaves behind: temp files and locks */
function leftovers(dir: string): string[] {
  return readdirSync(dir).filter((n) => n.includes(".designiq-") || n.startsWith(".designiq"));
}

/** a PowerShell child that opens `file` for reading, sharing read access only, for `ms`; resolves once it holds it */
async function hold(file: string, ms: number): Promise<ChildProcess> {
  const script =
    "$f = [IO.File]::Open($env:HOLD_PATH, 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('held'); " +
    "[Console]::Out.Flush(); Start-Sleep -Milliseconds ([int]$env:HOLD_MS); $f.Close()";
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env: { ...process.env, HOLD_PATH: file, HOLD_MS: String(ms) },
    stdio: ["ignore", "pipe", "inherit"],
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

test("a save waits while another program holds the model and succeeds once it is let go", { skip: SKIP }, async () => {
  const root = makeRepo({ [PATH]: bpmnProcess() });
  const { store, repo } = contextFor(root);
  const read = await store.read(repo, PATH);
  const holder = await hold(join(root, PATH), 600);
  try {
    const next = bpmnProcess("order", "Order handling");
    const started = Date.now();
    const out = await store.save(repo, PATH, { content: next, baseVersion: read.baseVersion });
    assert.ok(out.ok, JSON.stringify(out));
    assert.equal(readFileSync(join(root, PATH), "utf8"), next);
    assert.ok(Date.now() - started < 1600, "within the wait of about 1.6 s");
  } finally {
    await ended(holder);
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
