/**
 * The git seam's time limits (src/adapters/git/run.ts): a command that talks to a
 * remote ends when the remote stalls, a local one never gets a limit (review H10, H12).
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { gitSubcommand, NETWORK_LIMIT_MS, runGit } from "../src/adapters/git/run.ts";

test("gitSubcommand: past -C, -c and flags; only remote commands have a limit", () => {
  assert.equal(gitSubcommand(["-C", "/ws", "-c", "core.quotepath=false", "fetch", "origin"]), "fetch");
  assert.equal(gitSubcommand(["--no-pager", "log", "-1"]), "log");
  assert.equal(gitSubcommand(["clone", "--branch", "main", "url", "dir"]), "clone");
  for (const local of ["reset", "update-index", "merge", "add", "commit-tree", "diff"]) {
    assert.equal(NETWORK_LIMIT_MS[local], undefined, local);
  }
  for (const remote of ["clone", "fetch", "push"]) assert.ok((NETWORK_LIMIT_MS[remote] ?? 0) >= 60_000, remote);
});

test("a remote that accepts the connection and never answers: the fetch ends at its limit", async () => {
  // a TCP server that takes the connection and stays silent
  const held: Socket[] = [];
  const server = createServer((socket) => void held.push(socket));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const dir = mkdtempSync(join(tmpdir(), "designiq-gitrun-"));
  await runGit(["init", "-q", dir]);
  const started = Date.now();
  try {
    await assert.rejects(
      runGit(["-C", dir, "fetch", `http://127.0.0.1:${port}/acme/models.git`, "main"], {
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        timeoutMs: 1500,
      }),
    );
    assert.ok(Date.now() - started < 10_000, `ended after ${Date.now() - started} ms`);
    // the whole process group went, the remote helpers included (review of H10)
    await new Promise((resolve) => setTimeout(resolve, 500));
    const { execFileSync } = await import("node:child_process");
    const left = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" })
      .split("\n")
      .filter((line) => line.includes(`127.0.0.1:${port}/acme/models.git`));
    assert.deepEqual(left, [], "no git process of the stopped fetch is left");
  } finally {
    for (const socket of held) socket.destroy();
    server.close();
  }
});
