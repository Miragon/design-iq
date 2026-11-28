/**
 * The WebSocket upgrade's gate (src/http/ws-gate.ts) on a real HTTP server: an admitted
 * upgrade reaches the WebSocket server with its connection id (a client's own value
 * of that header is gone), a refused one reaches a real WebSocket client as close
 * 1013 with the reason, not as a dropped connection.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import type { Duplex } from "node:stream";
import { after, test } from "node:test";

import { CONNECTION_CAP_CLOSE } from "@designiq/contracts/live";
import { openLiveSession } from "@designiq/live-client";
import NodeWebSocket from "ws";

import { CONNECTION_HEADER, ConnectionLimiter } from "../src/domain/conn-limit.ts";
import { clientAddress } from "../src/http/client-address.ts";
import { refuseUpgrade, wsGate } from "../src/http/ws-gate.ts";

const limiter = new ConnectionLimiter({ total: 10, perAddress: 1, perUser: 10 });
const handed: Array<{ id: string | undefined; socket: Duplex }> = [];
const server = createServer();
server.on(
  "upgrade",
  wsGate({
    limiter,
    address: clientAddress({ trustedProxies: "", header: "x-forwarded-for" }),
    // stands in for Hocuspocus: accept and hold the socket
    upgrade: (request, socket) => {
      handed.push({ id: request.headers[CONNECTION_HEADER] as string | undefined, socket });
      const key = String(request.headers["sec-websocket-key"]);
      const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
    },
  }),
);
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = (server.address() as { port: number }).port;
after(() => {
  for (const h of handed) h.socket.destroy();
  server.close();
});

/** a raw upgrade request, so a header a browser could not set can be sent */
function rawUpgrade(headers: Record<string, string>): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: "127.0.0.1",
      port,
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": Buffer.from("0123456789abcdef").toString("base64"),
        ...headers,
      },
    });
    req.on("upgrade", (_res, socket) => resolve(socket));
    req.on("error", reject);
    req.end();
  });
}

test("an admitted upgrade carries its own connection id, never the client's", async () => {
  const client = await rawUpgrade({ [CONNECTION_HEADER]: "forged" });
  assert.equal(handed.length, 1);
  assert.match(handed[0]?.id ?? "", /^\d+$/);
  assert.notEqual(handed[0]?.id, "forged");
  assert.equal(limiter.fromAddress("127.0.0.1"), 1);

  // the address is at its cap: a real WebSocket client is told why
  const refused = await new Promise<{ code: number; reason: string }>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
    ws.addEventListener("close", (e) => resolve({ code: e.code, reason: e.reason }));
  });
  assert.deepEqual(refused, { code: CONNECTION_CAP_CLOSE, reason: "too many connections from your network address" });
  assert.equal(handed.length, 1, "the refused one never reached the WebSocket server");

  // the held connection closes: its slot is free again
  client.destroy();
  handed[0]?.socket.destroy();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(limiter.fromAddress("127.0.0.1"), 0);
  const next = await rawUpgrade({});
  assert.equal(handed.length, 2);
  next.destroy();
});

test("the live client hears the refusal: onRefused with the host's reason, and keeps retrying", async () => {
  const full = createServer();
  let attempts = 0;
  full.on("upgrade", (request, socket) => {
    attempts++;
    refuseUpgrade(request, socket, "the Live Host is at its connection limit");
  });
  await new Promise<void>((resolve) => full.listen(0, "127.0.0.1", resolve));
  const session = openLiveSession({
    url: `ws://127.0.0.1:${(full.address() as { port: number }).port}`,
    room: "acme/models/processes/order.bpmn",
    token: "t",
    WebSocketPolyfill: NodeWebSocket,
  });
  try {
    const reason = await new Promise<string>((resolve) => session.onRefused(resolve));
    assert.equal(reason, "the Live Host is at its connection limit");
    const until = Date.now() + 5000;
    while (attempts < 2 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(attempts >= 2, "the provider tries again on its own");
  } finally {
    session.destroy();
    full.close();
  }
});
