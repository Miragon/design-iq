/**
 * A `git` on PATH in front of the real one, for tests that need to see or slow down
 * the git commands the host runs (src/adapters/git/run.ts starts `git` by name): each
 * call's arguments are logged, and a fetch can be made to take a while (a remote that
 * answers slowly). PATH is the process's own, so a test file that uses it runs its
 * tests one after another (node:test's default within a file).
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const realGit = execFileSync("sh", ["-c", "command -v git"]).toString().trim();

/** run `fn` with the shim on PATH; `calls()` answers each git call's arguments so far */
export async function withGitShim<T>(
  fn: (calls: () => string[]) => Promise<T>,
  opts: { slowFetchS?: number } = {},
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "designiq-git-shim-"));
  const log = join(dir, "calls.log");
  writeFileSync(log, "");
  const slow = opts.slowFetchS ? `case " $* " in *" fetch "*) sleep ${opts.slowFetchS} ;; esac\n` : "";
  writeFileSync(join(dir, "git"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n${slow}exec '${realGit}' "$@"\n`);
  chmodSync(join(dir, "git"), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${dir}:${before ?? ""}`;
  try {
    return await fn(() => readFileSync(log, "utf8").split("\n").filter(Boolean));
  } finally {
    process.env.PATH = before;
    rmSync(dir, { recursive: true, force: true });
  }
}
