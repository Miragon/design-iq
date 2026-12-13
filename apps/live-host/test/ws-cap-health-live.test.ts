/**
 * What an operator sees of the connection caps on the real server (src/server.ts,
 * acceptance finding 38): a refused connection is a WARN line naming the setting and
 * its value, once per address a minute, and /healthz shows the live connections against
 * their caps to the holder of LIVE_HEALTH_SECRET only. Before, a refusal was an INFO
 * line among a stranger's, and nothing counted the connections.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import WebSocket from "ws";

import { type Teardown, teardown } from "./teardown.ts";
import { tempDir } from "./temp-dir.ts";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "server.ts");

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** the real Live Host on `content` and `data`; resolves once it is ready, and the test's teardown kills it */
function liveHost(
  close: Teardown,
  port: number,
  content: string,
  data: string,
): Promise<{ child: ChildProcess; log: string[] }> {
  const log: string[] = [];
  const child = spawn(process.execPath, [SERVER], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      LIVE_AUTH: "none",
      LIVE_HOST_CONTENT_DIR: content,
      LIVE_DATA_DIR: data,
      LIVE_PUBLIC_URL: `http://127.0.0.1:${port}`,
      GITHUB_REPO: "acme/models",
      // empty instead of unset: a developer's apps/live-host/.env never fills in what is already set
      GITHUB_APP_ID: "",
      GITHUB_CLIENT_ID: "",
      GITHUB_CLIENT_SECRET: "",
      TOKEN_MINT_URL: "",
      TENANT_INSTALLATION_ID: "",
      CELL_SECRET: "",
      LIVE_OIDC_ISSUER: "",
      LIVE_OIDC_JWKS_URL: "",
      LIVE_OIDC_CLIENT_ID: "",
      // under LIVE_AUTH=none every connection counts against its address
      LIVE_MAX_WS_PER_IP: "2",
      LIVE_HEALTH_SECRET: "health-secret",
    },
  });
  close.child(child);
  return new Promise((resolve, reject) => {
    const take = (chunk: Buffer): void => {
      for (const line of chunk.toString().split("\n")) if (line.trim()) log.push(line.trim());
      if (log.some((line) => line.includes("Live Host ready"))) resolve({ child, log });
    };
    child.stdout!.on("data", take);
    child.stderr!.on("data", take);
    child.on("exit", (code) => reject(new Error(`the Live Host exited (${code}):\n${log.join("\n")}`)));
  });
}

/** a socket that opened, or the close code of one the host refused */
function connect(url: string): Promise<{ socket: WebSocket; refused?: number }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    let opened = false;
    socket.once("open", () => {
      opened = true;
      // a refused upgrade opens too (the gate completes the handshake) and closes at once
      setTimeout(() => {
        if (socket.readyState === WebSocket.OPEN) resolve({ socket });
      }, 150);
    });
    socket.once("close", (code) => {
      if (opened) resolve({ socket, refused: code });
    });
    socket.once("error", reject);
  });
}

test("a connection refused at LIVE_MAX_WS_PER_IP: one WARN naming the setting, and the counts behind the health secret", async (t) => {
  // the sockets, then the host (killed and awaited), the folders last: one hook (test/teardown.ts)
  const close = teardown(t);
  const content = close.dir(tempDir("designiq-cap-content-"));
  const data = close.dir(tempDir("designiq-cap-data-"));
  mkdirSync(join(content, "processes"));
  writeFileSync(join(content, "designiq.yml"), "models: processes\n");
  writeFileSync(join(content, "processes", "a.bpmn"), '<definitions id="a" />\n');
  const port = await freePort();
  const host = await liveHost(close, port, content, data);
  const url = `ws://127.0.0.1:${port}/acme/models/processes/a.bpmn`;

  const first = await connect(url);
  const second = await connect(url);
  for (const { socket } of [first, second]) close.session({ destroy: () => socket.terminate() });
  assert.equal(first.refused, undefined);
  assert.equal(second.refused, undefined);
  const third = await connect(url);
  const fourth = await connect(url);
  assert.equal(third.refused, 1013, "Try Again Later");
  assert.equal(fourth.refused, 1013);

  await new Promise((resolve) => setTimeout(resolve, 100));
  const warnings = host.log.filter((line) => line.includes("connection refused at LIVE_MAX_WS_PER_IP"));
  assert.equal(warnings.length, 1, `one warning a minute for the address:\n${host.log.join("\n")}`);
  assert.match(
    warnings[0]!,
    /^\S+ WARN +connection refused at LIVE_MAX_WS_PER_IP=2: address 127\.0\.0\.1 is at its cap/,
  );

  // the counts: only for the holder of the health secret
  const open = await fetch(`http://127.0.0.1:${port}/healthz`);
  assert.equal(open.status, 200);
  assert.deepEqual(await open.json(), { status: "ok" });
  const behind = await fetch(`http://127.0.0.1:${port}/healthz`, {
    headers: { authorization: "Bearer health-secret" },
  });
  const detail = (await behind.json()) as { status: string; websockets: Record<string, unknown> };
  assert.equal(detail.status, "ok");
  const { since, ...counts } = detail.websockets;
  assert.ok(!Number.isNaN(Date.parse(String(since))));
  assert.deepEqual(counts, {
    open: 2,
    // LIVE_AUTH=none: no connection signs in
    signedIn: 0,
    waitingToSignIn: 2,
    peakOpen: 2,
    peakWaitingFromOneAddress: 2,
    limits: { LIVE_MAX_WS: 400, LIVE_MAX_WS_PER_IP: 2, LIVE_MAX_WS_PENDING: 400, LIVE_MAX_WS_PER_USER: 40 },
    refused: { LIVE_MAX_WS: 0, LIVE_MAX_WS_PER_IP: 2, LIVE_MAX_WS_PENDING: 0, LIVE_MAX_WS_PER_USER: 0 },
  });
});
