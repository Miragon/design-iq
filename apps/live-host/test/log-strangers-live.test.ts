/**
 * Lines a stranger causes over a WebSocket, across the real boundary (src/http/ws-gate.ts →
 * crossws → Hocuspocus → src/application/collab.ts), with the log as server.ts installs it
 * (src/log.ts): a message Hocuspocus cannot read and a frame ws refuses each wrote an error
 * line with its whole stack, as often as a client liked, before any sign-in, and nothing
 * throttled them (review M51, review of the operations theme). Now, until a connection signs
 * in, what is written for its bytes is a stranger's: its first line, bounded, through the
 * throttle server.ts puts behind it. The host's own lines on the way (an access check in the
 * sign-in) and everything after the sign-in are logged as any.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { openLiveSession } from "@designiq/live-client";
import { Server } from "@hocuspocus/server";
import WebSocket from "ws";

import { LineageStore } from "../src/adapters/sqlite/lineage-store.ts";
import type { Session } from "../src/adapters/sqlite/sessions.ts";
import { makeCollabHooks } from "../src/application/collab.ts";
import { ConnectionLimiter } from "../src/domain/conn-limit.ts";
import { DocSizeGuard } from "../src/domain/doc-size-guard.ts";
import { LogThrottle } from "../src/domain/log-throttle.ts";
import { clientAddress } from "../src/http/client-address.ts";
import { wsGate } from "../src/http/ws-gate.ts";
import { asHost, installLogger, type LogLevel } from "../src/log.ts";
import { CONTENT_CONFIG_FILE } from "../src/repos/content.ts";
import type { ConnectedRepo } from "../src/repos/registry.ts";

const REPO: ConnectedRepo = {
  fullName: "acme/models",
  defaultBranch: "main",
  private: false,
  avatarUrl: null,
  installationId: 1,
  suspended: false,
};
const ORDER = `${REPO.fullName}/processes/order.bpmn`;
const ALICE: Session = {
  id: "sess-alice",
  user: { login: "alice", name: "alice", avatarUrl: null, provider: "oidc" },
  createdAt: Date.now(),
};

// the log as server.ts installs it: a stranger's line through a throttle of 20 a minute
const written: Array<[LogLevel, string]> = [];
let clock = 0;
const strangers = new LogThrottle({
  limit: 20,
  windowMs: 60_000,
  write: (line) => asHost(() => console.log(line)),
  now: () => clock,
});
installLogger({
  format: "text",
  level: "info",
  write: (line, level) => void written.push([level, line]),
  stranger: (line) => strangers.line("lines of ws connections not signed in", `ws connection not signed in: ${line}`),
});

const workspace = mkdtempSync(join(tmpdir(), "designiq-strangers-"));
mkdirSync(join(workspace, "processes"));
writeFileSync(join(workspace, CONTENT_CONFIG_FILE), "models: processes\n");
writeFileSync(join(workspace, "processes", "order.bpmn"), '<definitions id="order" />\n');

const limiter = new ConnectionLimiter({ total: 1000, perAddress: 1000, perUser: 10 });
const hocuspocus = new Server({
  quiet: true,
  ...makeCollabHooks({
    lineage: new LineageStore(new DatabaseSync(":memory:"), REPO.fullName),
    docGuard: new DocSizeGuard(8_000_000),
    maxDocBytes: 8_000_000,
    sessions: { get: (id) => (id === ALICE.id ? ALICE : undefined) },
    // the host's own line in a sign-in a stranger's message started
    access: {
      canWrite: async (session) => {
        console.log(`access check for @${session.user.login}`);
        return true;
      },
    },
    registry: { get: (name) => (name.toLowerCase() === REPO.fullName ? REPO : undefined) },
    workspaces: { ensure: async () => workspace },
    contentConfig: () => ({ processes: "processes" }),
    liveDocs: new Set<string>(),
    connections: limiter,
  }),
});
const http = createServer();
http.on(
  "upgrade",
  wsGate({
    limiter,
    address: clientAddress({ trustedProxies: "", header: "x-forwarded-for" }),
    upgrade: (request, socket, head) =>
      (
        hocuspocus as unknown as { crossws: { handleUpgrade: (r: unknown, s: unknown, h: unknown) => void } }
      ).crossws.handleUpgrade(request, socket, head),
  }),
);
await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
const url = `ws://127.0.0.1:${(http.address() as { port: number }).port}`;

after(async () => {
  http.close();
  await hocuspocus.destroy();
  rmSync(workspace, { recursive: true, force: true });
});

/** open a socket, send `bytes` as one binary message (or `raw` bytes past the handshake), wait for its close */
async function stranger(send: { message?: Uint8Array; raw?: Buffer }): Promise<void> {
  const ws = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  const closed = new Promise<void>((resolve) => ws.once("close", () => resolve()));
  ws.on("error", () => undefined);
  if (send.message) ws.send(send.message);
  if (send.raw) (ws as unknown as { _socket: { write(b: Buffer): void } })._socket.write(send.raw);
  await closed;
}

async function until(what: string, condition: () => boolean, timeoutMs = 8000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("a flood of malformed messages and frames from strangers writes 20 short lines a minute, no error, no stack", async () => {
  // a message Hocuspocus cannot read: an error line with its stack each, before
  for (let i = 0; i < 60; i++) await stranger({ message: new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff]) });
  // a frame ws refuses (a masked frame with the reserved opcode 3): two error lines each, before
  for (let i = 0; i < 20; i++) await stranger({ raw: Buffer.from([0x83, 0x80, 1, 2, 3, 4]) });
  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.deepEqual(
    written.filter(([level]) => level === "error" || level === "warn"),
    [],
    "a stranger's bytes are no error of the host's",
  );
  const lines = written.map(([, line]) => line);
  const theirs = lines.filter((line) => line.includes("ws connection not signed in: "));
  assert.equal(theirs.length, 20, lines.join("\n"));
  assert.ok(
    theirs.every((line) => !line.includes(" at ") && line.length < 500),
    "the first line only, no stack",
  );
  assert.ok(
    theirs.some((line) => /Unexpected end of array|Integer out of Range/i.test(line)),
    theirs.join("\n"),
  );
  // the window's end tells what it held back: 60 messages, 20 frames of two lines each
  clock += 60_000;
  strangers.flush();
  assert.match(written.at(-1)![1], / INFO {2}80 more lines of ws connections not signed in within 60s, not logged/);
});

test("the host's own lines in a sign-in, and every line after it, are logged as any", async () => {
  const before = written.length;
  const session = openLiveSession({ url, room: ORDER, token: ALICE.id, WebSocketPolyfill: WebSocket });
  try {
    await session.whenSynced(5000);
    await until("connect line", () => written.slice(before).some(([, line]) => line.includes(`connect: ${ORDER}`)));
  } finally {
    session.destroy();
  }
  const lines = written.slice(before).map(([, line]) => line);
  assert.ok(
    lines.some((line) => / INFO {2}access check for @alice$/.test(line)),
    `the access check is the host's line:\n${lines.join("\n")}`,
  );
  assert.ok(
    lines.some((line) => line.endsWith(`INFO  connect: ${ORDER}`)),
    lines.join("\n"),
  );
  assert.ok(!lines.some((line) => line.includes("ws connection not signed in")), lines.join("\n"));
});
