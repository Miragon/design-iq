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

test("a refused client that resets does not stop the host; the refused socket is closed on the host's side", async () => {
  const held = await rawUpgrade({});
  const before = handed.length;
  // at the cap: refused; the client reads the 101 and resets the connection
  await new Promise<void>((resolve) => {
    const req = httpRequest({
      host: "127.0.0.1",
      port,
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": Buffer.from("fedcba9876543210").toString("base64"),
      },
    });
    req.on("upgrade", (_res, socket) => {
      socket.resetAndDestroy();
      resolve();
    });
    req.end();
  });
  // a well-behaved refused client too: the host's socket must close within the grace period
  const refused = await new Promise<number>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
    ws.addEventListener("close", (e) => resolve(e.code));
  });
  assert.equal(refused, CONNECTION_CAP_CLOSE);
  const connections = (): Promise<number> => new Promise((resolve) => server.getConnections((_e, n) => resolve(n)));
  const until = Date.now() + 5000;
  while ((await connections()) > 1 && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
  assert.equal(await connections(), 1, "only the held connection is left");
  assert.equal(handed.length, before);
  held.destroy();
  for (const h of handed) h.socket.destroy();
  await new Promise((r) => setTimeout(r, 50));
});

test("from a trusted proxy, the forwarded client decides the bucket", async () => {
  const proxied = new ConnectionLimiter({ total: 10, perAddress: 1, perUser: 10 });
  const gate = createServer();
  const admitted: Duplex[] = [];
  gate.on(
    "upgrade",
    wsGate({
      limiter: proxied,
      address: clientAddress({ trustedProxies: "127.0.0.1", header: "x-forwarded-for" }),
      // held, never released
      upgrade: (_request, socket) => {
        admitted.push(socket);
        socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
      },
    }),
  );
  await new Promise<void>((resolve) => gate.listen(0, "127.0.0.1", resolve));
  const gatePort = (gate.address() as { port: number }).port;
  const clients: Duplex[] = [];
  const through = (client: string): Promise<void> =>
    new Promise((resolve) => {
      const req = httpRequest({
        host: "127.0.0.1",
        port: gatePort,
        headers: {
          connection: "Upgrade",
          upgrade: "websocket",
          "sec-websocket-version": "13",
          "sec-websocket-key": Buffer.from("0123456789abcdef").toString("base64"),
          "x-forwarded-for": client,
        },
      });
      req.on("upgrade", (_res, socket) => {
        clients.push(socket);
        resolve();
      });
      req.on("error", () => resolve());
      req.end();
    });
  try {
    // one connection each for two people behind the proxy; a second one of the first is over its address's cap
    await through("10.0.0.7");
    await through("10.0.0.8");
    await through("10.0.0.7");
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(admitted.length, 2);
    assert.equal(proxied.fromAddress("10.0.0.7"), 1);
    assert.equal(proxied.fromAddress("10.0.0.8"), 1);
    assert.equal(proxied.fromAddress("127.0.0.1"), 0, "the proxy's own address counts for nothing");
  } finally {
    for (const socket of [...clients, ...admitted]) socket.destroy();
    gate.close();
  }
});

test("the live client hears the refusal: onRefused with the host's own reason, again on each retry", async () => {
  const full = createServer();
  full.on("upgrade", (request, socket) =>
    refuseUpgrade(request, socket, "too many connections from your network address"),
  );
  await new Promise<void>((resolve) => full.listen(0, "127.0.0.1", resolve));
  const session = openLiveSession({
    url: `ws://127.0.0.1:${(full.address() as { port: number }).port}`,
    room: "acme/models/processes/order.bpmn",
    token: "t",
    WebSocketPolyfill: NodeWebSocket,
  });
  try {
    // decided on the client's side: the second refusal means the provider retried on its own
    const reasons = await new Promise<string[]>((resolve) => {
      const heard: string[] = [];
      session.onRefused((reason) => {
        heard.push(reason);
        if (heard.length === 2) resolve(heard);
      });
    });
    assert.deepEqual(reasons, Array(2).fill("too many connections from your network address"));
  } finally {
    session.destroy();
    full.close();
  }
});

test("a dropped connection is no refusal: onRefused stays silent", async () => {
  const dropping = createServer();
  let attempts = 0;
  dropping.on("upgrade", (_request, socket) => {
    attempts++;
    socket.destroy();
  });
  await new Promise<void>((resolve) => dropping.listen(0, "127.0.0.1", resolve));
  const session = openLiveSession({
    url: `ws://127.0.0.1:${(dropping.address() as { port: number }).port}`,
    room: "acme/models/processes/order.bpmn",
    token: "t",
    WebSocketPolyfill: NodeWebSocket,
  });
  let refused = 0;
  session.onRefused(() => refused++);
  try {
    const until = Date.now() + 5000;
    while (attempts < 2 && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    assert.ok(attempts >= 1);
    assert.equal(refused, 0);
  } finally {
    session.destroy();
    dropping.close();
  }
});

test("a session destroyed while its socket still connects ends quietly: no error nobody hears", async () => {
  // the host never answers the upgrade, so the client's socket stays connecting
  const silent = createServer();
  const held: Duplex[] = [];
  silent.on("upgrade", (_request, socket) => held.push(socket));
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
  const session = openLiveSession({
    url: `ws://127.0.0.1:${(silent.address() as { port: number }).port}`,
    room: "acme/models/processes/order.bpmn",
    token: "t",
    WebSocketPolyfill: NodeWebSocket,
  });
  try {
    const until = Date.now() + 5000;
    while (held.length === 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
    assert.equal(held.length, 1);
    session.destroy();
    // `ws` reports the aborted handshake on the next tick; unheard, it is an uncaughtException
    // that fails this test
    await new Promise((r) => setTimeout(r, 50));
  } finally {
    // a failed assertion above must not leave the session retrying: it would hold the run open
    session.destroy();
    for (const socket of held) socket.destroy();
    silent.close();
  }
});

test("a connection that does not sign in within its deadline is ended; one that signs in stays (review M39)", async () => {
  const waiting = new ConnectionLimiter({ total: 10, perAddress: 10, perUser: 10 });
  const held: Duplex[] = [];
  const gated = createServer();
  gated.on(
    "upgrade",
    wsGate({
      limiter: waiting,
      address: clientAddress({ trustedProxies: "", header: "x-forwarded-for" }),
      upgrade: (request, socket) => {
        held.push(socket);
        // the sign-in, as onAuthenticate does it, for the client that says who it is
        if (request.headers["x-test-user"]) waiting.signIn(request.headers[CONNECTION_HEADER] as string, "petra");
        socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
      },
      signInWithinMs: 200,
    }),
  );
  await new Promise<void>((resolve) => gated.listen(0, "127.0.0.1", resolve));
  const gatedPort = (gated.address() as { port: number }).port;
  const open = (headers: Record<string, string>) =>
    new Promise<Duplex>((resolve, reject) => {
      const req = httpRequest({
        host: "127.0.0.1",
        port: gatedPort,
        headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", ...headers },
      });
      req.on("upgrade", (_res, socket) => resolve(socket));
      req.on("error", reject);
      req.end();
    });
  try {
    const stranger = await open({ "sec-websocket-key": "a2V5LW9uZS0xMjM0NTY3OA==" });
    const member = await open({ "sec-websocket-key": "a2V5LXR3by0xMjM0NTY3OA==", "x-test-user": "petra" });
    const strangerClosed = new Promise<void>((resolve) => stranger.once("close", () => resolve()));
    let memberClosed = false;
    member.once("close", () => (memberClosed = true));
    await strangerClosed;
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(memberClosed, false, "the signed-in connection stays");
    assert.equal(waiting.active, 1, "the stranger's slot is free again");
    assert.equal(waiting.pending, 0);
    member.destroy();
  } finally {
    for (const socket of held) socket.destroy();
    gated.close();
  }
});

test("once a shutdown began, an upgrade on a connection that outlived the listener is refused: the client retries elsewhere", async () => {
  let closing = false;
  const passed: string[] = [];
  const gate = createServer();
  gate.on(
    "upgrade",
    wsGate({
      limiter: new ConnectionLimiter({ total: 10, perAddress: 10, perUser: 10 }),
      address: clientAddress({ trustedProxies: "", header: "x-forwarded-for" }),
      upgrade: (_request, socket) => {
        passed.push("upgraded");
        socket.destroy();
      },
      closing: () => closing,
      log: () => undefined,
    }),
  );
  await new Promise<void>((resolve) => gate.listen(0, "127.0.0.1", resolve));
  after(() => gate.close());
  const gatePort = (gate.address() as { port: number }).port;
  closing = true;
  const refused = await new Promise<{ code: number; reason: string }>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${gatePort}/`);
    ws.addEventListener("close", (e) => resolve({ code: e.code, reason: e.reason }));
  });
  assert.deepEqual(refused, { code: CONNECTION_CAP_CLOSE, reason: "the Live Host is restarting" });
  assert.deepEqual(passed, [], "no room is loaded into a host that is going away");
});
