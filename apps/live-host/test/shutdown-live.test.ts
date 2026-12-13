/**
 * The shutdown of the real server (src/server.ts) under open editors (review M23,
 * M25, M27, L37, L45, L43):
 *
 * - a request that arrives on an open connection once SIGTERM came is answered
 *   503 with Retry-After, an upgrade is refused (the client retries and finds the
 *   next host); neither starts a write or loads a room while the documents flush;
 * - the editors' sockets end right after the flush, the host exits at once with 0,
 *   says "shutdown complete", and no "hard exit" line cries wolf;
 * - a document whose store still fails at the last try is named, and the exit
 *   code is 1: a stop that lost something says so to the platform too.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { openLiveSession } from "@designiq/live-client";
import { updateText } from "@designiq/live-client/text";
import WebSocket from "ws";

import { type Teardown, teardown } from "./teardown.ts";
import { tempDir } from "./temp-dir.ts";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "server.ts");
const ROOM = "acme/models/processes/open.bpmn";

async function until(what: string, condition: () => boolean, timeoutMs = 20_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** a model folder and a data directory, and the test's teardown: the sessions, then the hosts
 *  (killed and awaited), the folders last, in one hook (test/teardown.ts) */
function fixture(t: { after(fn: () => unknown): void }) {
  const close = teardown(t);
  const content = tempDir("designiq-stop-content-");
  const data = tempDir("designiq-stop-data-");
  // a models folder a test made read-only is writable again for its removal
  close.last(() => chmodSync(join(content, "processes"), 0o755));
  close.dir(content);
  close.dir(data);
  mkdirSync(join(content, "processes"));
  writeFileSync(join(content, "designiq.yml"), "models: processes\n");
  writeFileSync(join(content, "processes", "open.bpmn"), '<definitions id="open" />\n');
  return { content, data, close };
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
      GITHUB_APP_ID: "",
      GITHUB_CLIENT_ID: "",
      GITHUB_CLIENT_SECRET: "",
      TOKEN_MINT_URL: "",
      TENANT_INSTALLATION_ID: "",
      LIVE_OIDC_ISSUER: "",
      LIVE_OIDC_JWKS_URL: "",
      LIVE_OIDC_CLIENT_ID: "",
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

/** a raw connection that has sent the start of a request: busy, so the shutdown keeps it open */
async function halfSent(port: number, head: string): Promise<{ socket: Socket; answer: () => string }> {
  const socket = connect(port, "127.0.0.1");
  await new Promise<void>((resolve) => socket.once("connect", resolve));
  let answer = "";
  socket.on("data", (chunk: Buffer) => (answer += chunk.toString("latin1")));
  socket.on("error", () => undefined);
  socket.write(head);
  return { socket, answer: () => answer };
}

test("SIGTERM under an open editor: a request or upgrade still arriving is refused, the host exits at once with 0", async (t) => {
  const { content, data, close } = fixture(t);
  const port = await freePort();
  const host = await liveHost(close, port, content, data);
  const session = openLiveSession({
    url: `ws://127.0.0.1:${port}`,
    room: ROOM,
    token: "local",
    WebSocketPolyfill: WebSocket,
  });
  close.session(session);
  let synced = false;
  let online = false;
  session.onSynced(() => (synced = true));
  session.onOnline((up) => (online = up));
  await until("the editor synced", () => synced && online);
  updateText(session.content, '<definitions id="open" v="typed" />\n');

  // a save and an upgrade, each half sent when the signal comes
  const body = JSON.stringify({ content: "<definitions id='late' />\n", baseVersion: "x" });
  const save = await halfSent(
    port,
    `PUT /api/repos/acme/models/content?path=processes%2Fopen.bpmn HTTP/1.1\r\nHost: 127.0.0.1\r\n` +
      `Content-Type: application/json\r\nContent-Length: ${body.length}\r\n`,
  );
  const upgrade = await halfSent(
    port,
    "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\n",
  );
  // the host reads both heads before the signal: a connection whose first bytes it has
  // not read yet is idle, and the shutdown's server.close() ends idle connections at
  // once (Node 26 handled the signal before the bytes nearly every time)
  await new Promise((resolve) => setTimeout(resolve, 200));
  const exited = new Promise<number | null>((resolve) => host.child.once("exit", resolve));
  const sigterm = Date.now();
  host.child.kill("SIGTERM");
  await until("the editor's socket ended", () => !online, 5_000);
  save.socket.write(`\r\n${body}`);
  upgrade.socket.write(`Sec-WebSocket-Key: ${Buffer.from("0123456789abcdef").toString("base64")}\r\n\r\n`);
  await until("the save was answered", () => save.answer().includes("host/restarting"), 5_000);
  assert.match(save.answer(), /^HTTP\/1\.1 503 /);
  assert.match(save.answer(), /\r\nretry-after: 5\r\n/i);
  assert.match(save.answer(), /\r\nconnection: close\r\n/i);
  // the upgrade either meets the gate (a handshake closed at once with the reason) or
  // its connection, idle until then, was closed with the listener: no room loads
  await until("the upgrade's connection ended", () => upgrade.socket.destroyed || upgrade.socket.readableEnded, 5_000);
  assert.ok(
    upgrade.answer() === "" || upgrade.answer().includes("the Live Host is restarting"),
    JSON.stringify(upgrade.answer()),
  );
  assert.equal(await exited, 0);
  const took = Date.now() - sigterm;
  assert.ok(took < 5_000, `the host exited ${took}ms after SIGTERM, not at the 25 s hard exit`);
  const said = host.log.join("\n");
  assert.ok(!said.includes("hard exit"), said);
  assert.match(said, /flush complete: live documents persisted in \d+ms/);
  assert.match(said, /shutdown complete in \d+ms/);
  assert.ok(!said.includes("content saved"), "the save that came after the signal wrote nothing");
  // a clean stop: the next start has nothing to warn about (adapters/sqlite/instance-lock.ts, finding 43)
  const next = await liveHost(close, await freePort(), content, data);
  assert.ok(!next.log.some((line) => line.includes("did not finish a shutdown")), next.log.join("\n"));
});

test("a document whose store still fails at the shutdown is named, and the exit code is 1", async (t) => {
  const { content, data, close } = fixture(t);
  const port = await freePort();
  const host = await liveHost(close, port, content, data);
  const session = openLiveSession({
    url: `ws://127.0.0.1:${port}`,
    room: ROOM,
    token: "local",
    WebSocketPolyfill: WebSocket,
  });
  close.session(session);
  let synced = false;
  session.onSynced(() => (synced = true));
  await until("the editor synced", () => synced);
  // the models folder refuses every write from now on (a permission, a full disk)
  chmodSync(join(content, "processes"), 0o555);
  updateText(session.content, '<definitions id="open" v="cannot be written" />\n');
  await until("the store failed", () => host.log.some((line) => line.includes(`not stored: ${ROOM}`)));
  const exited = new Promise<number | null>((resolve) => host.child.once("exit", resolve));
  host.child.kill("SIGTERM");
  assert.equal(await exited, 1, host.log.join("\n"));
  const said = host.log.join("\n");
  assert.match(said, new RegExp(`flush complete in \\d+ms, except 1 document\\(s\\) given up: ${ROOM}`));
  assert.ok(!said.includes("hard exit"), said);
  // no clean stop: the next start warns that edits of the last seconds may be lost (finding 43)
  chmodSync(join(content, "processes"), 0o755);
  const next = await liveHost(close, await freePort(), content, data);
  const unclean = next.log.filter((line) => line.includes("did not finish a shutdown with every document stored"));
  assert.equal(unclean.length, 1, next.log.join("\n"));
  assert.match(unclean[0]!, /WARN .*the flush gave up a document/);
});
