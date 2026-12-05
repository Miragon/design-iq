/**
 * replaceFile (src/replace.ts) and the name of its temp file (replaceTempName,
 * isReplaceTemp, beside it): a file is replaced in one step whatever it is
 * called, and the temp file is recognisable, so a crash's leftover can be
 * removed and kept out of the change lists.
 */
import assert from "node:assert/strict";
import { chmodSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { mock, test } from "node:test";

import {
  isReplaceTemp,
  ReplaceBusyError,
  replaceFile,
  replaceTempName,
  WINDOWS_RENAME_DELAYS_MS,
} from "../src/replace.ts";
import { tempDir } from "./temp-dir.ts";

const UUID = "3f2b8c1e-9a4d-4e7f-b6c5-0d1e2f3a4b5c";
/** the tests of POSIX permission bits and the umask: Windows keeps neither (chmod there only sets the read-only
 *  attribute, and a folder's does not stop a new file), so they run everywhere else */
const POSIX_MODES = process.platform === "win32" ? "Windows keeps no POSIX permission bits or umask" : false;

test("a file named near the 255-byte limit is replaced: the temp name has a fixed length", async () => {
  const dir = tempDir("designiq-replace-");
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

test(
  "the temp file keeps the file's permission bits, and goes when the write fails",
  { skip: POSIX_MODES },
  async () => {
    const dir = tempDir("designiq-replace-");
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
  },
);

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

// ── designIQ local's options (ADR 0010, docs/local-designiq-design.md#compare-and-set) ──

test(
  "with fsync and exactMode the file is replaced and keeps its exact mode past the umask",
  { skip: POSIX_MODES },
  async () => {
    const dir = tempDir("designiq-replace-");
    const file = join(dir, "order.bpmn");
    writeFileSync(file, "<old/>");
    chmodSync(file, 0o666);
    const umask = process.umask(0o022);
    try {
      await replaceFile(file, "<new/>", { fsync: true, exactMode: true });
    } finally {
      process.umask(umask);
    }
    assert.equal(readFileSync(file, "utf8"), "<new/>");
    assert.equal(statSync(file).mode & 0o777, 0o666, "0666 survives a 022 umask");
    assert.deepEqual(readdirSync(dir), ["order.bpmn"], "no temp file left");
  },
);

test(
  "without options the umask applies as it always did: the Live Host's replace is unchanged",
  { skip: POSIX_MODES },
  async () => {
    const dir = tempDir("designiq-replace-");
    const file = join(dir, "order.bpmn");
    writeFileSync(file, "<old/>");
    chmodSync(file, 0o666);
    const umask = process.umask(0o022);
    try {
      await replaceFile(file, "<new/>");
    } finally {
      process.umask(umask);
    }
    assert.equal(statSync(file).mode & 0o777, 0o644);
  },
);

test("beforeRename runs after the temp file is written and right before the rename", async () => {
  const dir = tempDir("designiq-replace-");
  const file = join(dir, "order.bpmn");
  writeFileSync(file, "<old/>");
  const seen: string[][] = [];
  await replaceFile(file, "<new/>", {
    fsync: true,
    beforeRename: () => {
      // the target still holds the old text; the temp file is written beside it
      assert.equal(readFileSync(file, "utf8"), "<old/>");
      const names = readdirSync(dir).sort();
      seen.push(names);
      const temp = names.find((n) => isReplaceTemp(n));
      assert.ok(temp, "the temp file exists");
      assert.equal(readFileSync(join(dir, temp), "utf8"), "<new/>");
    },
  });
  assert.equal(seen.length, 1);
  assert.equal(readFileSync(file, "utf8"), "<new/>");
});

test("a beforeRename that throws leaves the target as it was, removes the temp file and rethrows", async () => {
  const dir = tempDir("designiq-replace-");
  const file = join(dir, "order.bpmn");
  writeFileSync(file, "<old/>");
  const stop = new Error("the target changed");
  await assert.rejects(
    () =>
      replaceFile(file, "<new/>", {
        beforeRename: async () => {
          throw stop;
        },
      }),
    (e) => e === stop,
  );
  assert.equal(readFileSync(file, "utf8"), "<old/>");
  assert.deepEqual(readdirSync(dir), ["order.bpmn"], "no temp file left");
});

// ── a rename Windows refuses while another program holds the target (renameRetry) ──

/** an error as node:fs gives one */
const errno = (code: string): NodeJS.ErrnoException => Object.assign(new Error(`${code}: rename`), { code });

/**
 * node:fs/promises' functions as spies for one test, replaceFile's imports included
 * (syncBuiltinESMExports), with `rename` failing as `fail` says for its nth call (1-based)
 */
async function withFs<T>(fail: (n: number) => string | undefined, run: () => Promise<T>) {
  const calls: string[] = [];
  const spies: Array<{ mock: { restore(): void } }> = (["stat", "writeFile", "open", "rm"] as const).map((name) =>
    mock.method(fsp, name, async function (this: unknown, ...args: unknown[]) {
      calls.push(name);
      return (originals[name] as (...a: unknown[]) => Promise<unknown>).apply(this, args);
    }),
  );
  let renames = 0;
  spies.push(
    mock.method(fsp, "rename", async (from: string, to: string) => {
      calls.push("rename");
      const code = fail(++renames);
      if (code !== undefined) throw errno(code);
      return originals.rename(from, to);
    }),
  );
  syncBuiltinESMExports();
  try {
    return {
      result: await run().then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      ),
      calls,
      renames,
    };
  } finally {
    for (const spy of spies) spy.mock.restore();
    syncBuiltinESMExports();
  }
}
const originals = { stat: fsp.stat, writeFile: fsp.writeFile, open: fsp.open, rm: fsp.rm, rename: fsp.rename };

test("renameRetry: a rename refused with EPERM twice succeeds on the third, and beforeRename runs again before each", async () => {
  const dir = tempDir("designiq-replace-");
  const file = join(dir, "order.bpmn");
  writeFileSync(file, "<old/>");
  let checks = 0;
  const run = await withFs(
    (n) => (n <= 2 ? "EPERM" : undefined),
    () =>
      replaceFile(file, "<new/>", {
        fsync: true,
        beforeRename: () => {
          checks++;
        },
        renameRetry: { delaysMs: [1, 1, 1] },
      }),
  );
  assert.deepEqual(run.result, { value: undefined });
  assert.equal(run.renames, 3, "two refused, the third done");
  assert.equal(checks, 3, "the second hash runs before every rename");
  assert.equal(readFileSync(file, "utf8"), "<new/>");
  assert.deepEqual(readdirSync(dir), ["order.bpmn"], "no temp file left");
});

test("renameRetry: EACCES and EBUSY are retried too; past the last delay the file is busy (content/busy)", async () => {
  const dir = tempDir("designiq-replace-");
  const file = join(dir, "order.bpmn");
  writeFileSync(file, "<old/>");
  const busy = await withFs(
    (n) => (n % 2 === 1 ? "EACCES" : "EBUSY"),
    () => replaceFile(file, "<new/>", { fsync: true, renameRetry: { delaysMs: [1, 2, 3] } }),
  );
  assert.equal(busy.renames, 4, "the first rename and one per delay");
  const error = (busy.result as { error?: unknown }).error;
  assert.ok(error instanceof ReplaceBusyError, "a ReplaceBusyError");
  assert.equal(error.code, "content/busy");
  assert.equal(error.attempts, 4);
  assert.equal(error.errno, "EBUSY", "the last refusal's errno");
  assert.equal(error.waitedMs, 6);
  assert.equal(error.path, file);
  assert.equal(readFileSync(file, "utf8"), "<old/>", "the target is as it was");
  assert.deepEqual(readdirSync(dir), ["order.bpmn"], "no temp file left");
  // another errno is no busy file: it reaches the caller at once, as it is
  const gone = await withFs(
    () => "EXDEV",
    () => replaceFile(file, "<new/>", { renameRetry: { delaysMs: [1, 1] } }),
  );
  assert.equal(gone.renames, 1);
  assert.equal(((gone.result as { error?: NodeJS.ErrnoException }).error ?? {}).code, "EXDEV");
  // a beforeRename that throws on a retry (the target changed meanwhile) ends it with its own error
  const stop = new Error("the target changed");
  let runs = 0;
  const changed = await withFs(
    () => "EPERM",
    () =>
      replaceFile(file, "<new/>", {
        beforeRename: () => {
          if (++runs === 2) throw stop;
        },
        renameRetry: { delaysMs: [1, 1, 1] },
      }),
  );
  assert.equal(changed.renames, 1);
  assert.equal((changed.result as { error?: unknown }).error, stop);
  assert.deepEqual(readdirSync(dir), ["order.bpmn"], "no temp file left");
});

test("renameRetry: a check the holder refuses as busy (it denies reading too) counts as a refused try, never a raw errno", async () => {
  const dir = tempDir("designiq-replace-");
  const file = join(dir, "order.bpmn");
  writeFileSync(file, "<old/>");
  // the holder opened the file without sharing reading: the second hash before each retry is refused with EBUSY
  let checks = 0;
  const held = await withFs(
    () => "EBUSY",
    () =>
      replaceFile(file, "<new/>", {
        fsync: true,
        beforeRename: () => {
          if (++checks > 1) throw errno("EBUSY");
        },
        renameRetry: { delaysMs: [1, 2, 3] },
      }),
  );
  const error = (held.result as { error?: unknown }).error;
  assert.ok(error instanceof ReplaceBusyError, `a ReplaceBusyError, not ${String(error)}`);
  assert.equal(error.attempts, 4, "the first try and one per delay");
  assert.equal(error.errno, "EBUSY");
  assert.equal(error.waitedMs, 6);
  assert.equal(checks, 4, "a check before every try");
  assert.equal(held.renames, 1, "no rename after a check that did not pass");
  assert.equal(readFileSync(file, "utf8"), "<old/>", "the target is as it was");
  assert.deepEqual(readdirSync(dir), ["order.bpmn"], "no temp file left");

  // already held when the first check runs, let go within the delays: the check passes, then the rename
  checks = 0;
  const brief = await withFs(
    () => undefined,
    () =>
      replaceFile(file, "<new/>", {
        beforeRename: () => {
          if (++checks <= 2) throw errno("EPERM");
        },
        renameRetry: { delaysMs: [1, 1, 1] },
      }),
  );
  assert.deepEqual(brief.result, { value: undefined });
  assert.equal(checks, 3, "two refused checks, then one that passed");
  assert.equal(brief.renames, 1, "one rename, after the check passed");
  assert.equal(readFileSync(file, "utf8"), "<new/>");
  assert.deepEqual(readdirSync(dir), ["order.bpmn"], "no temp file left");
});

test("without renameRetry a refused rename is thrown at once: the Live Host's calls are unchanged", async () => {
  for (const options of [undefined, {}, { fsync: true, exactMode: true, beforeRename: () => undefined }]) {
    const dir = tempDir("designiq-replace-");
    const file = join(dir, "order.bpmn");
    writeFileSync(file, "<old/>");
    const run = await withFs(
      () => "EPERM",
      () => replaceFile(file, "<new/>", options),
    );
    const error = (run.result as { error?: NodeJS.ErrnoException }).error;
    assert.equal(error?.code, "EPERM", "the rename's own error");
    assert.ok(!(error instanceof ReplaceBusyError));
    assert.equal(run.renames, 1, "one rename");
    if (options === undefined || Object.keys(options).length === 0) {
      assert.deepEqual(run.calls, ["stat", "writeFile", "rename", "rm"], "the Live Host's replace, call for call");
    }
    assert.equal(readFileSync(file, "utf8"), "<old/>");
    assert.deepEqual(readdirSync(dir), ["order.bpmn"], "no temp file left");
  }
});

test("WINDOWS_RENAME_DELAYS_MS waits 25 to 800 ms, about 1.6 s in all, as graceful-fs gives Windows", () => {
  assert.deepEqual(WINDOWS_RENAME_DELAYS_MS, [25, 50, 100, 200, 400, 800]);
});
