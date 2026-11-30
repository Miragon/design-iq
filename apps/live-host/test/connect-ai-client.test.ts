/**
 * The Connect an AI client dialog puts LIVE_MCP_CLIENT_ID and LIVE_MCP_CALLBACK_PORT into
 * the Claude Code command it hands people (finding 21, docs/mcp-integration.md), so a
 * value a shell would read, or a port no client can listen on, refuses the boot.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "server.ts");

/** boot server.ts without authentication and with `env`; its exit status and output */
function boot(env: Record<string, string>): { status: number | null; output: string } {
  const dataDir = mkdtempSync(join(tmpdir(), "live-host-connect-ai-"));
  try {
    const run = spawnSync(process.execPath, [SERVER], {
      encoding: "utf8",
      timeout: 60_000,
      env: { PATH: process.env.PATH, LIVE_DATA_DIR: dataDir, PORT: "0", LIVE_AUTH: "none", ...env },
    });
    return { status: run.status, output: `${run.stdout}\n${run.stderr}` };
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
}

test("LIVE_MCP_CLIENT_ID goes into a shell command: one that is no client id refuses the boot (finding 21)", () => {
  const id = boot({ LIVE_MCP_CLIENT_ID: "x; rm -rf ~" });
  assert.equal(id.status, 1, `the boot was not refused:\n${id.output}`);
  assert.match(id.output, /LIVE_MCP_CLIENT_ID must be an OAuth client id/);
  const port = boot({ LIVE_MCP_CALLBACK_PORT: "70000" });
  assert.equal(port.status, 1, `the boot was not refused:\n${port.output}`);
  assert.match(port.output, /LIVE_MCP_CALLBACK_PORT must be a whole number from 1 to 65535/);
});
