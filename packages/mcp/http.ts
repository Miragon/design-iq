#!/usr/bin/env node
/**
 * designiq-mcp-server — HTTP entry point (remote use, e.g. fly.io).
 *
 *   POST /mcp     → the MCP server over Streamable HTTP (stateless; same
 *                   read-only tools as the local stdio server — see tools.ts)
 *   GET  /healthz → liveness for the platform's health checks
 *
 * Binds 127.0.0.1 unless MCP_HOST names another address, and then starts only with
 * MCP_TOKEN (clients send "Authorization: Bearer <token>") or MCP_PUBLIC=1; on the
 * loopback it refuses a request that names another host (http-access.ts).
 *
 * Content repo: `--root <dir>` or DESIGNIQ_CONTENT_ROOT, as for the stdio server
 * (server.ts). Without either it serves the bundled example (process-documentation),
 * and says so: never with MCP_TOKEN, which protects content of one's own, so a
 * deployment that forgot its checkout does not hand its clients the example's models.
 *
 * Run: node packages/mcp/http.ts [--root <dir>]   (PORT defaults to 8080)
 */
import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { bearerAuth, send } from "@designiq/http-kit";
import { localhostHostValidation, mountStatelessMcp } from "@designiq/mcp-kit/mount";
import { cliRoot } from "@designiq/notations/cli";

import { httpAccessFromEnv } from "./http-access.ts";
import { contentRootFromEnv, createMcpServer, DEFAULT_ROOT, todosConfigFromEnv } from "./tools.ts";

// the content repo: --root or the environment, as server.ts reads it (finding 36: this
// entry point read the environment only, so `--root` served the bundled example)
const argv = process.argv.slice(2);
const chosen = argv.includes("--root") || contentRootFromEnv(process.env) !== undefined;
const ROOT = cliRoot(argv, { defaultRoot: DEFAULT_ROOT });

// list_todos is strictly opt-in (DESIGNIQ_TODOS_REPO + DESIGNIQ_TODOS_TOKEN, also
// read under the legacy BPM_TODOS_* names) — without a repo AND a token the tool // legacy-name-ok
// does not exist
const TODOS = todosConfigFromEnv(process.env);

let access: ReturnType<typeof httpAccessFromEnv>;
try {
  access = httpAccessFromEnv(process.env, { todos: TODOS !== undefined });
} catch (e) {
  console.error(`designiq-mcp-server: ${(e as Error).message}`);
  process.exit(2);
}
if (!existsSync(ROOT)) {
  // the bundled-example fallback only exists inside the monorepo checkout, never in an npm install
  console.error(
    `designiq-mcp-server: content root not found: ${ROOT}\n` +
      "Point the server at a content repo (a checkout with a root designiq.yml): --root <path> or DESIGNIQ_CONTENT_ROOT=<path>",
  );
  process.exit(2);
}
const { token: TOKEN } = access;
// a token protects content of one's own: without a content root the server would answer
// its clients with the bundled example's models instead, and look as if it worked
if (!chosen && TOKEN) {
  console.error(
    "designiq-mcp-server: no content repo given, so this server would answer with the bundled example " +
      `(${ROOT}) behind MCP_TOKEN.\n` +
      "Point it at your checkout: --root <path> or DESIGNIQ_CONTENT_ROOT=<path> (in the image: mount the checkout " +
      "and set DESIGNIQ_CONTENT_ROOT to the mount point). To serve the example on purpose, name it as the root.",
  );
  process.exit(2);
}
const localHost = access.localOnly ? localhostHostValidation() : undefined;

/** Stateless Streamable HTTP: one fresh server + transport per request (read-only tools, no session state). */
async function handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (TOKEN && !bearerAuth(req, TOKEN)) {
    send(res, 401, { error: "unauthorized" }, { "www-authenticate": "Bearer" });
    return;
  }
  if (req.method !== "POST") {
    send(
      res,
      405,
      {
        jsonrpc: "2.0",
        error: { code: -32000, message: "Stateless server: POST JSON-RPC messages to this endpoint." },
        id: null,
      },
      { allow: "POST" },
    );
    return;
  }
  // tool args are id-sized — 1 MB is a generous body cap for a read-only server
  await mountStatelessMcp(req, res, createMcpServer(ROOT, TODOS), { maxBytes: 1_000_000 });
}

const server = createServer(async (req, res) => {
  // a single unhandled throw in an async handler would take the whole process
  // down: fail per request instead
  try {
    // DNS rebinding: on the loopback, a request that names another host comes from a web page
    if (localHost && !localHost(req, res)) return;
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/healthz") return send(res, 200, "ok");
    if (url.pathname === "/mcp") return await handleMcp(req, res);
    return send(res, 404, "Not found");
  } catch (e) {
    console.error(`request failed: ${(e as Error).message}`);
    if (!res.headersSent) send(res, 500, "Internal error");
    else res.end();
  }
});
server.listen(access.port, access.host, () => {
  const { port } = server.address() as AddressInfo;
  const host = access.host.includes(":") ? `[${access.host}]` : access.host;
  const who = TOKEN ? "bearer-token protected" : access.localOnly ? "this computer only" : "public (MCP_PUBLIC=1)";
  const root = chosen ? ROOT : `${ROOT} (the bundled example: --root or DESIGNIQ_CONTENT_ROOT names your own)`;
  console.log(`designIQ MCP listening on http://${host}:${port}/mcp (${who}), repo root: ${root}`);
});
