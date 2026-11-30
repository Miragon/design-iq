/**
 * The read-only MCP server over HTTP (packages/mcp/http.ts) used to listen on every
 * interface and answer anyone without a token, a request that named another host (DNS
 * rebinding) included, and with the todo tracker configured it asked the tracker with
 * its own token for each of them (review M52, L75). Now it binds 127.0.0.1 unless
 * MCP_HOST says otherwise, refuses a foreign Host there, and does not start on
 * another address without MCP_TOKEN (or MCP_PUBLIC=1), nor with the tracker without
 * MCP_TOKEN anywhere. The rules are tabled on http-access.ts; the server is spawned
 * to prove it starts, binds and answers by them.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { httpAccessFromEnv, isLoopback } from "../http-access.ts";

const HTTP = fileURLToPath(new URL("../http.ts", import.meta.url));
const CONTENT = fileURLToPath(new URL("../../../process-documentation", import.meta.url));
const TODOS = { todos: true };
const NO_TODOS = { todos: false };

test("isLoopback: the loopback addresses and localhost, nothing else", () => {
  for (const host of ["127.0.0.1", "127.1.2.3", "::1", "[::1]", "localhost", "LOCALHOST"])
    assert.ok(isLoopback(host), host);
  for (const host of ["0.0.0.0", "::", "192.168.1.10", "10.0.0.1", "mcp.example.com", "127.0.0.1.example.com"])
    assert.ok(!isLoopback(host), host);
});

test("httpAccessFromEnv: by default the loopback, no token, and only requests that name it", () => {
  assert.deepEqual(httpAccessFromEnv({}, NO_TODOS), {
    host: "127.0.0.1",
    port: 8080,
    token: undefined,
    localOnly: true,
  });
});

test("httpAccessFromEnv: another address needs MCP_TOKEN, or MCP_PUBLIC=1", () => {
  assert.throws(() => httpAccessFromEnv({ MCP_HOST: "0.0.0.0" }, NO_TODOS), /without MCP_TOKEN anyone who reaches it/);
  assert.throws(() => httpAccessFromEnv({ MCP_HOST: "0.0.0.0", MCP_TOKEN: "" }, NO_TODOS), /MCP_TOKEN/);
  assert.deepEqual(httpAccessFromEnv({ MCP_HOST: "0.0.0.0", MCP_TOKEN: "s3cret", PORT: "9000" }, NO_TODOS), {
    host: "0.0.0.0",
    port: 9000,
    token: "s3cret",
    localOnly: false,
  });
  assert.equal(httpAccessFromEnv({ MCP_HOST: "0.0.0.0", MCP_PUBLIC: "1" }, NO_TODOS).token, undefined);
  assert.throws(() => httpAccessFromEnv({ MCP_HOST: "0.0.0.0", MCP_PUBLIC: "yes" }, NO_TODOS), /MCP_TOKEN/);
});

test("httpAccessFromEnv: the todo tracker needs MCP_TOKEN wherever the server listens", () => {
  assert.throws(() => httpAccessFromEnv({}, TODOS), /todo tracker is configured/);
  assert.throws(() => httpAccessFromEnv({ MCP_HOST: "0.0.0.0", MCP_PUBLIC: "1" }, TODOS), /todo tracker/);
  assert.equal(httpAccessFromEnv({ MCP_TOKEN: "s3cret" }, TODOS).token, "s3cret");
});

test("httpAccessFromEnv: a PORT that is no port is refused", () => {
  assert.throws(() => httpAccessFromEnv({ PORT: "http" }, NO_TODOS), /PORT must be a port number/);
});

// ── the server itself ─────────────────────────────────────────────────────────

/** the environment of a spawned server: nothing of this process's MCP_*, PORT or todo variables */
function envOf(vars: Record<string, string>): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(MCP_|PORT$|DESIGNIQ_|BPM_)/.test(name)), // legacy-name-ok: cleared
  );
  return { ...env, DESIGNIQ_CONTENT_ROOT: CONTENT, ...vars };
}

const running: ChildProcess[] = [];
after(() => {
  for (const child of running) child.kill();
});

/** the environment of a spawned server that names no content root (neither variable) */
function envWithoutRoot(vars: Record<string, string>): NodeJS.ProcessEnv {
  const { DESIGNIQ_CONTENT_ROOT: _unset, ...env } = envOf(vars);
  return env;
}

/** starts http.ts and resolves with the URL its first line names (and that line) */
function start(
  vars: Record<string, string>,
  opts: { args?: string[]; env?: NodeJS.ProcessEnv; line?: (text: string) => void } = {},
): Promise<string> {
  const child = spawn(process.execPath, [HTTP, ...(opts.args ?? [])], {
    env: opts.env ?? envOf(vars),
    stdio: ["ignore", "pipe", "pipe"],
  });
  running.push(child);
  return new Promise((resolve, reject) => {
    let out = "";
    child.stdout!.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      const url = /listening on (http:\/\/\S+\/mcp)/.exec(out)?.[1];
      if (url) {
        opts.line?.(out);
        resolve(url);
      }
    });
    child.stderr!.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.on("exit", (code) => reject(new Error(`http.ts exited ${code}: ${out}`)));
    setTimeout(() => reject(new Error(`http.ts named no URL within 15 s: ${out}`)), 15_000).unref();
  });
}

/** a tools/list POST to `url`, with the Host header given */
function toolsList(url: string, host: string, token?: string): Promise<{ status: number; body: string }> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        headers: {
          host,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let text = "";
        res.on("data", (chunk: Buffer) => (text += chunk.toString()));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: text }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("http.ts binds 127.0.0.1 by default and answers only requests that name the loopback", async () => {
  const url = await start({ PORT: "0" });
  const { hostname, port } = new URL(url);
  assert.equal(hostname, "127.0.0.1");
  const local = await toolsList(url, `127.0.0.1:${port}`);
  assert.equal(local.status, 200, local.body);
  assert.match(local.body, /"list_models"/);
  assert.equal((await toolsList(url, `localhost:${port}`)).status, 200);
  // a web page whose own DNS name now points at 127.0.0.1
  const rebound = await toolsList(url, `attacker.example:${port}`);
  assert.equal(rebound.status, 403, rebound.body);
  assert.doesNotMatch(rebound.body, /list_models/);
  // and no other address of this computer reaches it
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((a) => a && a.family === "IPv4" && !a.internal)?.address;
  if (lan) await assert.rejects(toolsList(`http://${lan}:${port}/mcp`, `${lan}:${port}`), /ECONNREFUSED/);
});

test("http.ts on another address refuses to start without MCP_TOKEN, naming the way out", () => {
  const run = spawnSync(process.execPath, [HTTP], {
    env: envOf({ PORT: "0", MCP_HOST: "0.0.0.0" }),
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(run.status, 2, run.stdout + run.stderr);
  assert.match(run.stderr, /MCP_HOST=0\.0\.0\.0 serves the network/);
  assert.doesNotMatch(run.stdout, /listening/);
});

test("http.ts with the todo tracker refuses to start without MCP_TOKEN, also on the loopback", () => {
  const run = spawnSync(process.execPath, [HTTP], {
    env: envOf({ PORT: "0", DESIGNIQ_TODOS_REPO: "acme/content", DESIGNIQ_TODOS_TOKEN: "ghp_x" }),
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(run.status, 2, run.stdout + run.stderr);
  assert.match(run.stderr, /todo tracker is configured/);
});

test("http.ts with MCP_TOKEN on another address answers the token and nobody else, whatever the Host", async () => {
  const url = await start({ PORT: "0", MCP_HOST: "0.0.0.0", MCP_TOKEN: "s3cret" });
  const port = new URL(url).port;
  const local = `http://127.0.0.1:${port}/mcp`;
  assert.equal((await toolsList(local, `mcp.example.com:${port}`)).status, 401);
  assert.equal((await toolsList(local, `mcp.example.com:${port}`, "wrong")).status, 401);
  const ok = await toolsList(local, `mcp.example.com:${port}`, "s3cret");
  assert.equal(ok.status, 200, ok.body);
});

test("http.ts refuses a content root that is not there", () => {
  const run = spawnSync(process.execPath, [HTTP], {
    env: envOf({ PORT: "0", DESIGNIQ_CONTENT_ROOT: join(CONTENT, "no-such-folder") }),
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(run.status, 2, run.stdout + run.stderr);
  assert.match(run.stderr, /content root not found/);
});

/** tools/call list_models on `url` (the loopback, no token): the ids it lists */
async function modelIds(url: string): Promise<string> {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "list_models", arguments: {} },
  });
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        headers: {
          host: new URL(url).host,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
      },
      (res) => {
        let text = "";
        res.on("data", (chunk: Buffer) => (text += chunk.toString()));
        res.on("end", () => resolve(text));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("http.ts serves the checkout --root names, as server.ts does, not the bundled example (finding 36)", async (t) => {
  const repo = mkdtempSync(join(tmpdir(), "mcp-http-root-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  writeFileSync(join(repo, "designiq.yml"), "models: models\n");
  cpSync(join(CONTENT, "processes", "order-to-cash.bpmn"), join(repo, "models", "only-in-this-checkout.bpmn"));
  let line = "";
  const url = await start({}, { args: ["--root", repo], env: envWithoutRoot({ PORT: "0" }), line: (l) => (line = l) });
  assert.ok(line.includes(`repo root: ${repo}`), line);
  assert.doesNotMatch(line, /bundled example/);
  const listed = await modelIds(url);
  assert.match(listed, /only-in-this-checkout/);
  assert.doesNotMatch(listed, /invoice-handling/, "the bundled example's models");
});

test("http.ts without a content root names the bundled example it serves, and refuses it behind MCP_TOKEN", async () => {
  let line = "";
  await start({}, { env: envWithoutRoot({ PORT: "0" }), line: (l) => (line = l) });
  assert.match(
    line,
    /repo root: .*process-documentation \(the bundled example: --root or DESIGNIQ_CONTENT_ROOT names your own\)/,
  );
  // a token protects content of one's own: a deployment that forgot its checkout must not look as if it worked
  const run = spawnSync(process.execPath, [HTTP], {
    env: envWithoutRoot({ PORT: "0", MCP_HOST: "0.0.0.0", MCP_TOKEN: "s3cret" }),
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(run.status, 2, run.stdout + run.stderr);
  assert.match(run.stderr, /no content repo given, so this server would answer with the bundled example/);
  assert.match(run.stderr, /--root <path> or DESIGNIQ_CONTENT_ROOT=<path>/);
  assert.doesNotMatch(run.stdout, /listening/);
});
